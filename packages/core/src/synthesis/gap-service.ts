/**
 * Capability gaps: Mercury looks back at requests, recognises the tools it lacks and builds them.
 *
 *   signals (cheap, no model)  ->  reflection (a model reads the traces)  ->  gap list (counted,
 *   persistent)  ->  build (author, checks, repair)  ->  tool in use, draft, or "blocked: needs ..."
 *
 * There are two ways in: right after a chat run that shows a signal, and a regular look-back over
 * older runs, including scheduled ones. A third one is explicit: a user asks for a tool.
 *
 * Safety rules that hold everywhere in this file:
 *   - nothing happens while `selfExtension.enabled` is false;
 *   - text from outside (web pages, mail, files) is never shown to the reflecting model. Runs whose
 *     request itself came from outside are ignored completely;
 *   - a tool is only built without being asked for when an administrator's own runs showed the gap.
 *     Other users add to the count, but never to the wording of what is built;
 *   - a tool with file or command access that was derived only from runs that had read outside
 *     content waits for approval, even when approval is automatic otherwise;
 *   - the policy (hosts, files, commands) is never widened here. A gap that needs more is `blocked`
 *     and says what it needs.
 */
import type { MercuryConfig } from '../config/schema.js';
import type { Db } from '../db/db.js';
import type { EventBus } from '../events/bus.js';
import type { Logger } from '../logging/logger.js';
import { triggerSimilarity } from '../distill/generalize.js';
import { errorClass, loadRunTrace, renderSteps, toolSummary, type LearningTrace } from '../learning/trace.js';
import { fromJson } from '../db/db.js';
import { errorMessage, extractJson } from '../types/common.js';
import { asksForTool, gapSignals, type GapSignal } from './gap-signals.js';
import { GapStore, type CapabilityGap, type GapKind, type GapStatus } from './gap-store.js';
import { hostAllowed } from './policy.js';
import type { SynthesizeInput, SynthesizeOutcome } from './synthesizer.js';
import type { SynthBlocked, SynthesizedToolRecord } from './types.js';

export interface GapServiceDeps {
  config: MercuryConfig;
  db: Db;
  bus: EventBus;
  logger: Pick<Logger, 'info' | 'warn' | 'debug'>;
  /** Asks a model; the answer has to be JSON. */
  complete(prompt: string): Promise<string>;
  /** The tools that exist right now. */
  tools(): { name: string; description: string }[];
  /** Author, check and (when approved) install a tool. */
  build(input: SynthesizeInput): Promise<SynthesizeOutcome>;
  isAdmin(userId: string): boolean;
  /** Keeps a hint such as "use tool X for this". */
  addLesson?(text: string, userId: string, runId: string): Promise<unknown> | unknown;
  now?(): number;
}

/** One answer of the reflecting model, checked and cleaned. */
export interface GapFinding {
  kind: GapKind | 'unused';
  title: string;
  spec: string;
  /** Positions (1-based) of the requests that show it. */
  requests: number[];
  reason: string;
  requested: boolean;
  /** Known gap this repeats. */
  sameAs?: string;
  existingTool?: string;
  advice: string;
  needs: SynthBlocked['needs'];
}

export interface LookBackResult {
  /** Runs looked at (signals only, no model). */
  runs: number;
  /** Requests shown to the model. */
  analysed: number;
  found: CapabilityGap[];
  built: CapabilityGap[];
  /** More runs are waiting for the next pass. */
  more: boolean;
}

export interface GapBuildResult {
  ok: boolean;
  gap: CapabilityGap;
  reason?: string;
  record?: SynthesizedToolRecord;
}

/** A request together with how often it happened (scheduled tasks repeat the same one). */
interface Case {
  trace: LearningTrace;
  signals: GapSignal[];
  runIds: string[];
}

const DAY = 86_400_000;
const MAX_ATTEMPTS = 3;
const BATCH = 6;
const PASS_BATCHES = 6;
const PASS_RUNS = 500;
const FIRST_LOOK_DAYS = 90;
const GROUP_CAP = 200;
const SAME = 0.6;
const DIRECT = 'asked for directly';
const NOTICED = 'noticed while working';
const HEALTH_DAYS = 14;
const HEALTH_MIN_CALLS = 20;
const TICK_MS = 3_600_000;
const FIRST_TICK_MS = 120_000;

/** Error classes that a setting, a key or a network can cure. Everything else is not a configuration gap. */
const OUTSIDE_CAUSE = /^(?:HTTP \d+|timeout|host not found|connection failed|not configured|blocked or rate limited|no results|program not found|python module )/;

const clip = (s: string, n: number): string => {
  const one = (s || '').replace(/\s+/g, ' ').trim();
  return one.length > n ? `${one.slice(0, n)}...` : one;
};

/** Key of the one entry about a tool that exists but does not work as it is set up. */
const healthKey = (tool: string): string => `health:${tool}`;

const slug = (s: string): string => s.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '-').replace(/^-+|-+$/g, '').slice(0, 80);

const pause = (): Promise<void> => new Promise((r) => setImmediate(r));

/** The question put to the reflecting model. Exported so that tests can check what it contains. */
export function buildGapPrompt(cases: Case[], tools: { name: string; description: string }[], known: CapabilityGap[], admin: boolean): string {
  const requests = cases.map((c, i) => {
    const t = c.trace;
    const tainted = t.taintedFrom !== Infinity;
    // A model may have copied text of a page into later arguments or into the answer.
    const wish = asksForTool(t.input);
    const steps = wish && tainted ? { ...t, steps: t.steps.map((s, k) => (k >= t.taintedFrom ? { ...s, args: {} } : s)) } : t;
    return [
      `### Request ${i + 1}${c.runIds.length > 1 ? ` (a scheduled task, ${c.runIds.length} similar runs)` : ''}`,
      `Request text: ${clip(t.input, 1500)}`,
      `Outcome: ${t.status}. Signals: ${c.signals.map((s) => s.text).join('; ') || 'none'}`,
      `Tools used: ${toolSummary(t)}`,
      `Steps:\n${renderSteps(steps, 3500)}`,
      tainted ? 'Answer: (not shown, because this run read content from outside)' : `Answer (beginning): ${clip(t.output, 700)}`,
    ].join('\n');
  });
  return [
    'You review work that the AI agent Mercury has done, to find tools it lacks. Mercury can write new tools for itself, so a well described gap becomes a real tool.',
    '',
    'What a new tool can be: a separate small program (Python or Node.js) that receives JSON, computes, reads and writes files in the working folder, starts installed programs, contacts named internet hosts, and returns text. It can NOT call other Mercury tools, ask a language model, or use accounts and keys Mercury does not have.',
    '',
    'Kinds of findings:',
    '- "missing": no listed tool can do what was needed, so the request failed, was refused, was only partly fulfilled, or ended with instructions instead of a result.',
    '- "inefficient": it was done, but with a program or commands written only for this run, or with many detours, although one general tool would do it in a single call and the same need will come up again.',
    '- "configuration": a listed tool exists for it but lacks a key or a setting, or keeps failing. No new tool is needed.',
    '- "unused": a listed tool could have done it well, but Mercury did not use it.',
    '',
    'Rules:',
    '- Most requests need no new tool. An empty list is a normal and good answer. Never invent a gap.',
    '- Describe a general capability that helps with many future requests, not the topic of one request. Wrong: "newsletter about agents". Right: "compile and run a source file in the language it is written in".',
    '- No finding for: one-off calculations, things a language model does well by itself (writing, translating, summarising), or needs that only other Mercury tools can serve.',
    '- If the user asked Mercury to add, build or write a tool for itself, that is a finding of kind "missing" with "requested": true, even if Mercury answered with a stand-alone script. "requested" is false in all other cases.',
    '- Several requests about the same capability are ONE finding. If a known gap below covers it, repeat its id in "sameAs".',
    '- "spec" tells a programmer what to build: purpose, inputs (names and types), what is returned, important cases, limits and error handling. 4 to 10 sentences. No names, addresses or other personal details from the requests.',
    '',
    `Known gaps:\n${known.length ? known.map((g, i) => `[g${i + 1}] ${g.title} (${g.status})`).join('\n') : '(none)'}`,
    '',
    `Tools Mercury has:\n${tools.map((t) => `- ${t.name}: ${clip(t.description, 140)}`).join('\n')}`,
    '',
    `Requests${admin ? '' : ' (of a user without administrator rights: describe the capability only, quote nothing)'}:`,
    ...requests,
    '',
    'Answer with JSON only:',
    '{"gaps":[{"kind":"missing|inefficient|configuration|unused","sameAs":"g1 or null","title":"capability in at most 12 words, in English","spec":"...","requests":[1],"evidence":"what in the steps shows the gap, one sentence","requested":false,"existingTool":"name or null","advice":"for configuration and unused: what to do, one sentence","needs":{"filesystem":false,"shell":false,"network":false,"hosts":["example.org"],"other":"key or account needed, or empty"}}]}',
  ].join('\n');
}

/** Read the model's answer; anything unusable is dropped silently. */
export function parseFindings(raw: string, requestCount: number, known: CapabilityGap[]): GapFinding[] {
  const parsed = extractJson<{ gaps?: unknown }>(raw);
  const list = Array.isArray(parsed?.gaps) ? parsed.gaps : [];
  const out: GapFinding[] = [];
  for (const x of list.slice(0, 10) as Record<string, unknown>[]) {
    if (!x || typeof x !== 'object') continue;
    const kind = String(x.kind ?? '') as GapFinding['kind'];
    const title = clip(String(x.title ?? ''), 140);
    if (!['missing', 'inefficient', 'configuration', 'unused'].includes(kind) || title.length < 6) continue;
    const requests = [...new Set((Array.isArray(x.requests) ? x.requests : [x.requests]).map(Number))].filter((n) => Number.isInteger(n) && n >= 1 && n <= requestCount);
    if (!requests.length) {
      if (requestCount !== 1) continue;
      requests.push(1);
    }
    const n = (x.needs ?? {}) as Record<string, unknown>;
    const hosts = (Array.isArray(n.hosts) ? n.hosts : []).map((h) => String(h).toLowerCase().trim()).filter((h) => /^(?:\*\.)?[a-z0-9-]+(?:\.[a-z0-9-]+)+$/.test(h) && !/(?:^|\.)example\.(?:org|com|net)$/.test(h));
    const other = typeof n.other === 'string' && !/^(?:none|no|null|n\/a|-)?$/i.test(n.other.trim()) ? clip(n.other, 200) : '';
    const ref = /^g(\d+)$/.exec(String(x.sameAs ?? '').trim());
    const same = ref ? known[Number(ref[1]) - 1]?.id : undefined;
    out.push({
      kind, title, requests, requested: x.requested === true,
      spec: String(x.spec ?? '').trim().slice(0, 4000),
      reason: clip(String(x.evidence ?? ''), 300),
      advice: clip(String(x.advice ?? ''), 400),
      needs: { ...(n.filesystem === true ? { filesystem: true } : {}), ...(n.shell === true ? { shell: true } : {}), ...(n.network === true || hosts.length ? { network: true } : {}), ...(hosts.length ? { hosts } : {}), ...(other ? { other } : {}) },
      ...(same ? { sameAs: same } : {}),
      ...(typeof x.existingTool === 'string' && x.existingTool && x.existingTool !== 'null' ? { existingTool: x.existingTool } : {}),
    });
  }
  return out;
}

export class CapabilityGapService {
  readonly store: GapStore;
  private off: (() => void)[] = [];
  private timer?: NodeJS.Timeout;
  private firstTimer?: NodeJS.Timeout;
  private pending = new Set<Promise<unknown>>();
  private buildChain: Promise<unknown> = Promise.resolve();
  private looking?: Promise<LookBackResult>;
  private stopped = false;

  constructor(private readonly d: GapServiceDeps) {
    this.store = new GapStore(d.db);
  }

  private get cfg(): MercuryConfig['selfExtension'] {
    return this.d.config.selfExtension;
  }

  private now(): number {
    return this.d.now?.() ?? Date.now();
  }

  isEnabled(): boolean {
    return this.cfg.enabled === true;
  }

  /** Listen for finished runs and look back regularly. Safe to call while disabled: it stays idle. */
  start(opts: { timer?: boolean } = {}): void {
    this.stopped = false;
    // A build that was cut off by a restart starts over.
    for (const g of this.store.list({ status: 'building' })) this.store.update(g.id, { status: 'open' });
    this.off.push(
      this.d.bus.on('run.end', (e) => {
        if (!this.isEnabled() || !this.cfg.reflect || !e.runId) return;
        const id = e.runId;
        this.track(this.reflectOnRun(id).then(() => this.buildDue()));
      }),
    );
    if (opts.timer === false) return;
    const tick = (): void => {
      if (this.isEnabled() && this.cfg.reflect && this.lookBackDue()) this.track(this.lookBack());
    };
    this.firstTimer = setTimeout(tick, FIRST_TICK_MS);
    this.timer = setInterval(tick, TICK_MS);
    this.firstTimer.unref?.();
    this.timer.unref?.();
  }

  async stop(): Promise<void> {
    this.stopped = true;
    for (const off of this.off.splice(0)) off();
    clearTimeout(this.firstTimer);
    clearInterval(this.timer);
  }

  /** Wait until all background work is done (tests, command line). */
  async flush(): Promise<void> {
    while (this.pending.size) await Promise.allSettled([...this.pending]);
  }

  private track(p: Promise<unknown>): void {
    const q = p.catch((err) => this.d.logger.warn('capability gaps: background work failed', { error: errorMessage(err) })).finally(() => this.pending.delete(q));
    this.pending.add(q);
  }

  // ───────────── reading and deciding ─────────────

  list(status?: GapStatus): CapabilityGap[] {
    return this.store.list(status ? { status } : {});
  }

  get(id: string): CapabilityGap | undefined {
    return this.store.get(id);
  }

  dismiss(id: string): CapabilityGap | undefined {
    const g = this.store.get(id);
    return g && this.store.update(g.id, { status: 'dismissed' });
  }

  reopen(id: string): CapabilityGap | undefined {
    const g = this.store.get(id);
    return g && this.store.update(g.id, { status: 'open', attempts: 0, lastError: undefined });
  }

  /** The tool was deleted or refused by a person: do not build it again by itself. */
  toolRemoved(toolName: string): void {
    for (const g of this.store.byTool(toolName)) this.store.update(g.id, { status: 'dismissed', toolName: undefined, toolId: undefined, lastError: 'the tool was removed' });
  }

  /** A draft was approved by a person. */
  toolApproved(toolName: string, toolId: string): void {
    for (const g of this.store.byTool(toolName)) this.store.update(g.id, { status: 'built', toolId, lastError: undefined });
  }

  // ───────────── reflection ─────────────

  /** Look at one finished chat run. Does nothing for runs without a signal. */
  async reflectOnRun(runId: string): Promise<CapabilityGap[]> {
    if (!this.isEnabled()) return [];
    const trace = loadRunTrace(this.d.db, runId);
    if (!trace || trace.kind !== 'chat' || !this.eligible(trace) || this.store.reviewed(runId)) return [];
    const signals = gapSignals(trace, { score: this.score(runId) });
    if (!signals.length) return [];
    // The agent took care of it itself with its own tool for this.
    if (trace.steps.some((s) => s.tool === 'extend_yourself' && s.ok)) {
      this.store.markReviewed(runId);
      return [];
    }
    return (await this.analyse([{ trace, signals, runIds: [runId] }])) ?? [];
  }

  /** How the reflection rated the run; undefined when it was not rated (yet). */
  private score(runId: string): number | undefined {
    const s = this.d.db.get<{ score: number | null }>('SELECT score FROM reflections WHERE run_id = ? ORDER BY created_at DESC LIMIT 1', runId)?.score;
    return typeof s === 'number' ? s : undefined;
  }

  private eligible(t: LearningTrace): boolean {
    return !!t.userId && t.depth === 0 && t.taintedFrom !== 0 && (t.status === 'completed' || t.status === 'error');
  }

  /** Ask the model about requests of ONE user. Undefined when the model could not be reached. */
  private async analyse(cases: Case[]): Promise<CapabilityGap[] | undefined> {
    const userId = cases[0]!.trace.userId!;
    const admin = this.d.isAdmin(userId);
    const known = this.store.list().slice(0, 60);
    const tools = this.d.tools();
    let raw: string;
    try {
      raw = await this.d.complete(buildGapPrompt(cases, tools, known, admin));
    } catch (err) {
      this.d.logger.warn('capability gaps: reflection failed', { error: errorMessage(err) });
      return undefined;
    }
    const found: CapabilityGap[] = [];
    for (const f of parseFindings(raw, cases.length, known)) {
      const g = await this.record(f, cases, userId, admin, tools, known);
      if (g && !found.some((x) => x.id === g.id)) found.push(g);
    }
    for (const c of cases) for (const id of c.runIds) if (!this.store.reviewed(id)) this.store.markReviewed(id);
    return found;
  }

  private async record(f: GapFinding, cases: Case[], userId: string, admin: boolean, tools: { name: string }[], known: CapabilityGap[]): Promise<CapabilityGap | undefined> {
    const mine = f.requests.map((n) => cases[n - 1]!);
    if (f.kind === 'unused') {
      const tool = f.existingTool && tools.some((t) => t.name === f.existingTool) ? f.existingTool : undefined;
      // Only when the run did not use it at all: otherwise the finding is wrong.
      if (tool && mine.every((c) => !c.trace.steps.some((s) => s.tool === tool))) await this.d.addLesson?.(`For "${f.title}" use the tool ${tool} instead of a detour.${f.advice ? ` ${f.advice}` : ''}`, userId, mine[0]!.trace.runId);
      return undefined;
    }
    const wish = mine.some((c) => asksForTool(c.trace.input));
    const requested = admin && f.requested && wish;
    const clean = requested || mine.some((c) => c.trace.taintedFrom === Infinity);
    const evidence = mine.map((c) => ({ runId: c.trace.runId, at: c.trace.startedAt, task: admin ? clip(c.trace.input, 400) : '(request of another user)', reason: f.reason }));
    // A key or setting belongs to a tool that exists. One entry per tool, shared with the health check below.
    const broken = f.kind === 'configuration' && f.existingTool && tools.some((t) => t.name === f.existingTool) ? f.existingTool : undefined;
    return this.merge({ finding: f, runIds: mine.flatMap((c) => c.runIds), evidence, requested, admin, clean, userId, ...(broken ? { key: healthKey(broken) } : {}) }, known);
  }

  /** Add a finding to a known gap or create a new one. */
  private merge(x: { finding: Omit<GapFinding, 'requests'>; runIds: string[]; evidence: CapabilityGap['evidence']; requested: boolean; admin: boolean; clean: boolean; userId: string; key?: string }, known = this.store.list()): CapabilityGap {
    const f = x.finding;
    const key = x.key ?? slug(f.title);
    const kind = f.kind as GapKind;
    // What others wrote never becomes part of a specification or of what an administrator is told to do.
    const spec = x.admin ? f.spec : '';
    const advice = x.admin ? f.advice : '';
    let gap = x.key ? this.store.get(x.key) : undefined;
    gap ??= f.sameAs ? this.store.get(f.sameAs) : undefined;
    gap ??= known.map((g) => ({ g, s: triggerSimilarity(g.title, f.title) })).filter((m) => m.s >= SAME).sort((a, b) => b.s - a.s)[0]?.g;
    gap ??= this.store.get(key);
    const isNew = !gap;
    gap ??= this.store.create({ key, title: f.title, spec, kind, advice, userId: x.userId, requested: x.requested, adminEvidence: x.admin, tainted: !x.clean, needs: x.admin ? f.needs : {} });
    // Read again: another finding of the same answer may have changed it.
    gap = this.store.get(gap.id)!;
    let added = 0;
    for (const id of x.runIds) if (this.store.addRun(gap.id, id)) added += 1;
    const wake = x.requested && (gap.status === 'dismissed' || gap.status === 'failed');
    const updated = this.store.update(gap.id, {
      count: gap.count + added,
      evidence: [...gap.evidence, ...x.evidence.filter((e) => !gap!.evidence.some((y) => y.runId === e.runId))],
      ...(x.requested ? { requested: true } : {}),
      ...(x.admin ? { adminEvidence: true } : {}),
      ...(x.clean ? { tainted: false } : {}),
      // The first administrator's run supplies the specification; a later one only when it says more.
      ...(x.admin && spec.length > gap.spec.length * (gap.spec ? 1.3 : 0) && ['open', 'failed', 'blocked', 'dismissed'].includes(gap.status) ? { spec, needs: f.needs } : {}),
      ...(x.admin && advice && !gap.advice ? { advice } : {}),
      ...(x.requested && gap.kind === 'configuration' && kind !== 'configuration' ? { kind } : {}),
      ...(wake ? { status: 'open' as const, attempts: 0 } : {}),
    })!;
    if (isNew) this.emit('gap.found', updated);
    return updated;
  }

  private emit(type: 'gap.found' | 'gap.built' | 'gap.draft' | 'gap.blocked' | 'gap.failed', g: CapabilityGap): void {
    this.d.bus.emit({ type, ...(g.userId ? { userId: g.userId } : {}), data: { id: g.id, title: g.title, kind: g.kind, status: g.status, count: g.count, ...(g.toolName ? { tool: g.toolName } : {}), ...(g.lastError ? { reason: clip(g.lastError, 300) } : {}) } });
  }

  /**
   * A need stated directly: by the agent through its tool, or by a person on the command line.
   * Text from a run that had read outside content is marked, so that a risky tool waits for approval.
   */
  note(x: { need: string; spec?: string; examples?: string[]; userId: string; runId?: string; requested?: boolean; tainted?: boolean; needs?: SynthBlocked['needs'] }): CapabilityGap {
    const admin = this.d.isAdmin(x.userId);
    const at = new Date(this.now()).toISOString();
    const runId = x.runId ?? `manual:${at}`;
    const trace = x.runId ? loadRunTrace(this.d.db, x.runId) : undefined;
    const tainted = x.tainted ?? (!!trace && trace.taintedFrom !== Infinity);
    // The agent says that the tool was asked for. In a run that has read outside content only the request itself proves it.
    const requested = !!x.requested && (!trace || !tainted || asksForTool(trace.input));
    const tasks = x.examples?.length ? x.examples : [x.need];
    // A second try in the same run, with other words: still the same wish.
    const earlier = trace && this.store.list().filter((g) => ['open', 'failed', 'blocked'].includes(g.status) && g.evidence.some((e) => e.runId === runId && (e.reason === DIRECT || e.reason === NOTICED)))
      .map((g) => ({ g, s: triggerSimilarity(g.title, x.need) })).filter((m) => m.s >= SAME / 2).sort((a, b) => b.s - a.s)[0]?.g;
    if (earlier) this.store.update(earlier.id, { spec: x.spec ?? x.need, title: clip(x.need, 140) });
    return this.merge({
      finding: { ...(earlier ? { sameAs: earlier.id } : {}), kind: 'missing', title: clip(x.need, 140), spec: x.spec ?? x.need, reason: requested ? DIRECT : NOTICED, requested, advice: '', needs: x.needs ?? {} },
      runIds: [runId],
      evidence: tasks.slice(0, 3).map((t, i) => ({ runId: i ? `${runId}#${i}` : runId, at, task: admin ? clip(t, 400) : '(request of another user)', reason: requested ? DIRECT : NOTICED })),
      requested: admin && requested, admin, clean: !tainted, userId: x.userId,
    });
  }

  // ───────────── looking back ─────────────

  lookBackDue(): boolean {
    if (this.cfg.lookBackHours <= 0) return false;
    if (this.store.state('gaps.more') === '1') return true;
    const last = Date.parse(this.store.state('gaps.lastLookBack') ?? '');
    return !Number.isFinite(last) || this.now() - last >= this.cfg.lookBackHours * 3_600_000;
  }

  /** Review older runs that were not looked at yet, then build what is due. */
  async lookBack(opts: { maxBatches?: number; build?: boolean; onProgress?: (m: string) => void } = {}): Promise<LookBackResult> {
    if (!this.isEnabled()) return { runs: 0, analysed: 0, found: [], built: [], more: false };
    this.looking ??= this.runLookBack(opts).finally(() => (this.looking = undefined));
    return this.looking;
  }

  private async runLookBack(opts: { maxBatches?: number; build?: boolean; onProgress?: (m: string) => void }): Promise<LookBackResult> {
    const floor = new Date(this.now() - FIRST_LOOK_DAYS * DAY).toISOString();
    const from = this.store.state('gaps.watermark') ?? floor;
    const rows = this.d.db.all<{ id: string; user_id: string; kind: string; input: string | null; started_at: string }>(
      "SELECT id, user_id, kind, substr(input, 1, 600) AS input, started_at FROM runs WHERE started_at > ? AND depth = 0 AND user_id IS NOT NULL AND kind IN ('chat','schedule') AND status IN ('completed','error') ORDER BY started_at ASC LIMIT ?",
      from > floor ? from : floor, PASS_RUNS,
    );
    // Scheduled tasks repeat the same request; they are one case with a count.
    const groups = new Map<string, typeof rows>();
    for (const r of rows) {
      if (this.store.reviewed(r.id)) continue;
      const key = r.kind === 'schedule' ? `${r.user_id}|${(r.input ?? '').toLowerCase().replace(/[\d\s]+/g, ' ')}` : `${r.user_id}|${r.id}`;
      const g = groups.get(key);
      if (g) g.push(r);
      else groups.set(key, [r]);
    }
    const byUser = new Map<string, { c: Case; at: string }[]>();
    for (const g of groups.values()) {
      await pause();
      if (this.stopped) break;
      const sample = g.slice(-5).map((r) => loadRunTrace(this.d.db, r.id)).filter((t): t is LearningTrace => !!t && this.eligible(t));
      const hits = sample.map((trace) => ({ trace, signals: gapSignals(trace, { score: this.score(trace.runId) }) })).filter((h) => h.signals.length && !h.trace.steps.some((s) => s.tool === 'extend_yourself' && s.ok));
      if (!hits.length) continue;
      const newest = hits[hits.length - 1]!;
      const n = Math.min(GROUP_CAP, Math.max(1, Math.round((g.length * hits.length) / sample.length)));
      const ids = [newest.trace.runId, ...g.map((r) => r.id).filter((id) => id !== newest.trace.runId).slice(-(n - 1) || g.length)].slice(0, n);
      const list = byUser.get(newest.trace.userId!) ?? [];
      list.push({ c: { ...newest, runIds: ids }, at: g[0]!.started_at });
      byUser.set(newest.trace.userId!, list);
    }
    const batches: { cases: Case[]; at: string }[] = [];
    for (const list of byUser.values()) for (let i = 0; i < list.length; i += BATCH) batches.push({ cases: list.slice(i, i + BATCH).map((x) => x.c), at: list[i]!.at });
    batches.sort((a, b) => a.at.localeCompare(b.at));

    const max = Math.max(1, opts.maxBatches ?? PASS_BATCHES);
    const found = new Map<string, CapabilityGap>();
    let analysed = 0;
    let reached = true;
    for (const [i, b] of batches.slice(0, max).entries()) {
      if (this.stopped) break;
      opts.onProgress?.(`reading requests, part ${i + 1} of ${Math.min(max, batches.length)}`);
      const gaps = await this.analyse(b.cases);
      if (!gaps) {
        reached = false;
        break;
      }
      analysed += b.cases.length;
      for (const g of gaps) found.set(g.id, g);
    }
    const rest = batches.length > max || !reached;
    // The mark only moves over runs that were really looked at.
    if (reached && !this.stopped && rows.length) this.store.setState('gaps.watermark', rest ? before(batches[max]!.at) : rows[rows.length - 1]!.started_at);
    const more = reached && (rest || rows.length === PASS_RUNS);
    this.store.setState('gaps.more', more ? '1' : '0');
    this.store.setState('gaps.lastLookBack', new Date(this.now()).toISOString());
    for (const g of this.checkToolHealth()) found.set(g.id, g);
    const built = opts.build === false || this.stopped ? [] : await this.buildDue(opts.onProgress);
    this.d.logger.info('capability gaps: look-back finished', { runs: rows.length, analysed, found: found.size, built: built.length, more });
    return { runs: rows.length, analysed, found: [...found.values()].map((g) => this.store.get(g.id) ?? g), built, more };
  }

  /** Tools that keep failing for reasons outside Mercury: a key, a setting or a blocked service. No model needed. */
  checkToolHealth(): CapabilityGap[] {
    if (!this.isEnabled()) return [];
    const since = new Date(this.now() - HEALTH_DAYS * DAY).toISOString();
    const registered = new Set(this.d.tools().map((t) => t.name));
    const rows = this.d.db.all<{ name: string; n: number; bad: number }>(
      "SELECT json_extract(data,'$.name') AS name, COUNT(*) AS n, SUM(CASE WHEN json_extract(data,'$.ok') = 0 THEN 1 ELSE 0 END) AS bad FROM events WHERE type = 'tool.result' AND ts >= ? GROUP BY 1 HAVING n >= ?",
      since, HEALTH_MIN_CALLS,
    );
    const out: CapabilityGap[] = [];
    for (const r of rows) {
      if (!registered.has(r.name)) continue;
      const key = healthKey(r.name);
      const old = this.store.get(key);
      if (Number(r.bad) * 2 <= Number(r.n)) {
        if (old && old.status === 'open') this.store.update(old.id, { status: 'solved' });
        continue;
      }
      const errors = new Map<string, number>();
      for (const e of this.d.db.all<{ data: unknown }>("SELECT data FROM events WHERE type = 'tool.result' AND ts >= ? AND json_extract(data,'$.name') = ? AND json_extract(data,'$.ok') = 0 ORDER BY ts DESC LIMIT 200", since, r.name)) {
        const d = fromJson<{ error?: string; preview?: string }>(e.data, {});
        const cls = errorClass(String(d.error ?? d.preview ?? ''));
        errors.set(cls, (errors.get(cls) ?? 0) + 1);
      }
      const top = [...errors.entries()].sort((a, b) => b[1] - a[1])[0];
      if (!top || !OUTSIDE_CAUSE.test(top[0])) continue;
      const advice = `${r.name} failed in ${r.bad} of ${r.n} calls within ${HEALTH_DAYS} days, mostly: ${top[0]}. A key or another service for this tool usually solves it.`;
      const gap = old ?? this.store.create({ key, title: `${r.name} fails too often`, kind: 'configuration', adminEvidence: true, advice });
      const next = this.store.update(gap.id, { count: Number(r.bad), advice, ...(old?.status === 'solved' ? { status: 'open' as const } : {}) })!;
      if (!old) this.emit('gap.found', next);
      if (!old || old.status === 'solved') out.push(next);
    }
    return out;
  }

  // ───────────── building ─────────────

  /** Are the needs of a blocked gap covered by the current policy? */
  private granted(g: CapabilityGap): boolean {
    const n = g.needs;
    const p = this.cfg;
    if (n.other || !Object.keys(n).length) return false;
    return (!n.filesystem || p.allowFilesystem) && (!n.shell || p.allowShell) && (!n.network || p.allowNetwork) && (n.hosts ?? []).every((h) => hostAllowed(h, p.allowedHosts));
  }

  private buildsToday(): number {
    return Number(this.store.state(`gaps.builds.${new Date(this.now()).toISOString().slice(0, 10)}`) ?? 0);
  }

  /** Gaps that may be turned into a tool now without asking, most wanted first. */
  due(): CapabilityGap[] {
    if (!this.isEnabled() || !this.cfg.autoBuild) return [];
    for (const g of this.store.list({ status: 'blocked' })) if (g.adminEvidence && this.granted(g)) this.store.update(g.id, { status: 'open', lastError: undefined });
    return this.store
      .list({ status: 'open' })
      .filter((g) => g.kind !== 'configuration' && g.adminEvidence && g.spec && g.attempts < MAX_ATTEMPTS && (g.requested || g.count >= this.cfg.missThreshold));
  }

  async buildDue(onProgress?: (m: string) => void): Promise<CapabilityGap[]> {
    const built: CapabilityGap[] = [];
    for (const g of this.due()) {
      if (this.stopped || this.buildsToday() >= this.cfg.maxBuildsPerDay) break;
      onProgress?.(`building a tool: ${g.title}`);
      const r = await this.build(g.id, { actor: 'system', automatic: true, ...(onProgress ? { onProgress } : {}) });
      if (r?.ok) built.push(r.gap);
      // No model available: trying the next gap would fail the same way.
      if (r && !r.ok && /^authoring failed/.test(r.reason ?? '')) break;
    }
    return built;
  }

  /** Build the tool for a gap. One build at a time; a second request waits. */
  async build(id: string, opts: { actor?: string; automatic?: boolean; onProgress?: (m: string) => void } = {}): Promise<GapBuildResult | undefined> {
    const run = this.buildChain.then(() => this.buildOne(id, opts));
    this.buildChain = run.catch(() => undefined);
    return run;
  }

  private async buildOne(id: string, opts: { actor?: string; automatic?: boolean; onProgress?: (m: string) => void }): Promise<GapBuildResult | undefined> {
    const gap = this.store.get(id);
    if (!gap) return undefined;
    if (!this.isEnabled()) return { ok: false, gap, reason: 'self-extending tools are disabled (selfExtension.enabled = false)' };
    if (gap.status === 'built' && gap.toolName && this.d.tools().some((t) => t.name === gap.toolName)) return { ok: true, gap, reason: `the tool ${gap.toolName} exists already` };
    // While this one waited, another build or a person may have settled it.
    if (opts.automatic && gap.status !== 'open') return { ok: false, gap, reason: `the gap is ${gap.status} now` };
    this.store.update(gap.id, { status: 'building' });
    if (opts.automatic) this.store.setState(`gaps.builds.${new Date(this.now()).toISOString().slice(0, 10)}`, String(this.buildsToday() + 1));
    let r: SynthesizeOutcome;
    try {
      r = await this.d.build({
        capability: gap.title,
        spec: gap.spec || gap.title,
        examples: gap.evidence.map((e) => e.task).filter((t) => !t.startsWith('(')).slice(-5),
        context: gap.count > 1 ? `Noticed in ${gap.count} runs. ${gap.evidence.at(-1)?.reason ?? ''}` : gap.evidence.at(-1)?.reason ?? '',
        actor: opts.actor ?? 'system',
        gapKey: gap.key,
        ...(opts.onProgress ? { onProgress: opts.onProgress } : {}),
        ...(gap.tainted && !gap.requested ? { holdForApproval: (draft) => draft.capabilities.filesystem || draft.capabilities.shell } : {}),
      });
    } catch (err) {
      r = { ok: false, reason: `authoring failed: ${errorMessage(err)}` };
    }
    if (r.ok) {
      const live = r.record.approval === 'approved';
      const next = this.store.update(gap.id, { status: live ? 'built' : 'draft', toolName: r.record.draft.name, toolId: r.record.id, lastError: undefined })!;
      this.emit(live ? 'gap.built' : 'gap.draft', next);
      this.d.logger.info(live ? 'self-extension: new tool in use' : 'self-extension: new tool waits for approval', { tool: r.record.draft.name, gap: gap.title });
      return { ok: true, gap: next, record: r.record };
    }
    if (r.blocked) {
      const next = this.store.update(gap.id, { status: 'blocked', needs: r.blocked.needs, lastError: r.blocked.reason })!;
      this.emit('gap.blocked', next);
      return { ok: false, gap: next, reason: r.blocked.reason, ...(r.record ? { record: r.record } : {}) };
    }
    const unreachable = r.reason.startsWith('authoring failed');
    const attempts = gap.attempts + (unreachable ? 0 : 1);
    const next = this.store.update(gap.id, { status: attempts >= MAX_ATTEMPTS ? 'failed' : 'open', attempts, lastError: r.reason })!;
    if (!unreachable) this.emit('gap.failed', next);
    this.d.logger.warn('self-extension: no working tool yet', { gap: gap.title, attempts, reason: clip(r.reason, 300) });
    return { ok: false, gap: next, reason: r.reason, ...(r.record ? { record: r.record } : {}) };
  }
}

/** A timestamp just below the given one, so that a "later than" query still finds it. */
function before(iso: string): string {
  return new Date(Date.parse(iso) - 1).toISOString();
}
