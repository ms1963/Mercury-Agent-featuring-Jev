/**
 * MemoryManager — one façade over all memory types:
 *
 *   working     → the run's message list (compressed by agent/compression.ts)
 *   episodic    → sessions + messages with FTS5 search      (EpisodicStore)
 *   semantic    → facts/lessons with hybrid vector search    (FactStore)
 *   procedural  → skills                                     (SkillRegistry, separate)
 *   curated     → bounded MEMORY.md / USER.md                (CuratedMemory)
 *   user model  → Honcho-like traits                         (UserModel)
 *   blackboard  → shared multi-agent scratch space           (Blackboard)
 *   knowledge   → ingested sources, RAG with provenance       (KnowledgeStore)
 *   external    → pluggable MemoryProviders + ContextEngines
 *
 * Everything is scoped per user id, with an additional namespace dimension (v1.4.0) on top of
 * scope. Writes/reads/forgets can be governed: policy-gated, PII-aware, retention-bounded and
 * recorded to a queryable audit ledger. Governance is OFF by default (backward-compatible).
 */
import { mkdtempSync, readFileSync, realpathSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, join, resolve, sep } from 'node:path';
import type { PolicyEngine } from '../auth/policy.js';
import type { MercuryConfig } from '../config/schema.js';
import type { Db } from '../db/db.js';
import type { EventBus } from '../events/bus.js';
import type { Logger } from '../logging/logger.js';
import type { HookManager } from '../plugins/hooks.js';
import type { AuditLog } from '../security/audit.js';
import { extractDocument, kindOf, sniffMime } from '../documents/extract.js';
import { MercuryError, errorMessage, nowIso, type Principal } from '../types/common.js';
import { Blackboard } from './blackboard.js';
import { CuratedMemory, type CuratedFile } from './curated.js';
import { EpisodicStore, type SessionHit } from './episodic.js';
import { externalIdOf, fenceMemory, mergeRecall, ProviderLinkStore, redactOutbound, stripMemoryFences } from './external.js';
import { FactStore, type Fact } from './facts.js';
import { MemoryAuditStore, scanPii, type MemoryAuditEntry, type MemoryAuditQuery } from './governance.js';
import { KnowledgeStore, type KnowledgeChunk, type KnowledgeDoc } from './knowledge.js';
import type { ContextEngine, EmbeddingProvider, MemoryItem, MemoryProvider, MemoryTurnMessage } from './providers.js';
import { UserModel } from './user-model.js';

/** Summariser used for session search (wired to the LLM by the runtime). */
export type Summarizer = (userId: string, query: string, text: string) => Promise<string>;

export interface RememberOptions {
  kind?: 'fact' | 'lesson' | 'preference' | 'note';
  scope?: string;
  /** Namespace dimension on top of scope (v1.4.0). Defaults to the configured default namespace. */
  namespace?: string;
  tags?: string[];
  importance?: number;
  source?: string;
  /** Also add to the curated MEMORY.md / USER.md file. */
  curated?: CuratedFile;
  /** Acting principal, used for policy enforcement + audit attribution when governance is on. */
  principal?: Principal;
}

/** Options for a governed recall / forget. */
export interface RecallOptions {
  namespace?: string;
  principal?: Principal;
  /** Ask the active external provider too (default true). buildContext passes `memory.external.prefetch`. */
  external?: boolean;
  /** Session the recall happens in (passed on to the provider). */
  sessionId?: string;
}

/** Operations Mercury performs against an external memory provider. */
export type ProviderOp = 'write' | 'recall' | 'forget' | 'sync' | 'health' | 'prefetch';

/** Per-provider status as shown by `mercury memory provider status`, `/api/memory` and the Memory panel. */
export interface MemoryProviderInfo {
  name: string;
  active: boolean;
  capabilities: { forget: boolean; health: boolean; syncTurn: boolean };
  errors: number;
  /** Writes / turn syncs given up after the one retry (or because the retry queue was full). */
  dropped: number;
  lastError?: string;
  lastOp?: ProviderOp;
  lastErrorAt?: string;
  /** Mercury facts mirrored to this provider with a known provider id. */
  links: number;
  /** Local facts already deleted whose provider copy still has to be removed. */
  pendingDeletes: number;
}

export interface MemoryProviderStatus {
  /** `memory.external.provider` as configured (`none` = off). */
  configured: string;
  /** Name of the provider that actually receives data, or null. */
  active: string | null;
  /** off | active | missing (configured but no such plugin loaded) | blocked (denied by policy-as-code). */
  state: 'off' | 'active' | 'missing' | 'blocked';
  blockedReason?: string;
  /** Failed writes / turn syncs waiting for their retry. */
  queue: number;
  settings: { redactPii: boolean; maxRecall: number; timeoutMs: number; prefetch: boolean; syncTurns: boolean };
  providers: MemoryProviderInfo[];
}

export interface MemoryProviderHealthResult {
  provider: string;
  ok: boolean;
  /** False when the provider has no `health()` method. */
  checked: boolean;
  detail?: string;
  latencyMs?: number;
}

type ProviderResult<T> = { ok: true; value: T } | { ok: false; error: string };
interface RetryJob {
  provider: string;
  op: ProviderOp;
  userId: string;
  attempt: (signal: AbortSignal) => Promise<unknown>;
  onOk?: (value: unknown) => void;
}

export class MemoryManager {
  readonly facts: FactStore;
  readonly curated: CuratedMemory;
  readonly episodic: EpisodicStore;
  readonly userModel: UserModel;
  readonly blackboard: Blackboard;
  readonly knowledge: KnowledgeStore;
  readonly memoryAudit: MemoryAuditStore;
  /** Mercury fact id → provider id links (migration 18), used to propagate deletes. */
  readonly links: ProviderLinkStore;
  private providers: MemoryProvider[] = [];
  private engines: ContextEngine[] = [];
  summarizer?: Summarizer;
  /** Set by the runtime: provider errors are logged as warnings. */
  logger?: Logger;
  /**
   * Set by the runtime: returns a reason when policy-as-code denies sending memory to `provider`
   * (pseudo-tool `memory.external.<provider>`), undefined when allowed.
   */
  egressCheck?: (provider: string) => string | undefined;
  private providerStats = new Map<string, { errors: number; dropped: number; lastError?: string; lastOp?: ProviderOp; lastErrorAt?: string }>();
  private retryQueue: RetryJob[] = [];
  private retryTimer?: ReturnType<typeof setTimeout>;
  private inflight = new Set<Promise<unknown>>();

  constructor(
    private config: MercuryConfig,
    db: Db,
    readonly embedder: EmbeddingProvider,
    private bus?: EventBus,
    private hooks?: HookManager,
    private policy?: PolicyEngine,
    private audit?: AuditLog,
  ) {
    this.facts = new FactStore(db, embedder);
    this.curated = new CuratedMemory(config.dataDir, { memory: config.memory.memoryCharLimit, user: config.memory.userCharLimit });
    this.episodic = new EpisodicStore(db);
    this.userModel = new UserModel(db);
    this.blackboard = new Blackboard(db);
    this.knowledge = new KnowledgeStore(db, embedder);
    this.memoryAudit = new MemoryAuditStore(db);
    this.links = new ProviderLinkStore(db);
  }

  /** Register a provider. It receives data only once selected with `memory.external.provider`. */
  addProvider(p: MemoryProvider): void {
    this.providers.push(p);
  }
  addContextEngine(e: ContextEngine): void {
    this.engines.push(e);
  }
  providerNames(): string[] {
    return this.providers.map((p) => p.name);
  }

  /** The registered provider named by `memory.external.provider` (case-insensitive), ignoring policy. */
  private selectedProvider(): MemoryProvider | undefined {
    const sel = this.config.memory.external.provider.trim().toLowerCase();
    if (!sel || sel === 'none') return undefined;
    return this.providers.find((p) => p.name.toLowerCase() === sel);
  }

  /** The one provider that may receive data: selected, registered and not denied by policy-as-code. */
  activeProvider(): MemoryProvider | undefined {
    const p = this.selectedProvider();
    return p && !this.egressCheck?.(p.name) ? p : undefined;
  }

  private stat(name: string) {
    let s = this.providerStats.get(name);
    if (!s) this.providerStats.set(name, (s = { errors: 0, dropped: 0 }));
    return s;
  }

  /** A provider failure: never thrown, but emitted on the bus, logged and counted. */
  private providerError(provider: string, op: ProviderOp, userId: string, err: unknown): string {
    const message = redactOutbound(errorMessage(err), { pii: false }).text.slice(0, 300);
    const s = this.stat(provider);
    s.errors++;
    s.lastError = message;
    s.lastOp = op;
    s.lastErrorAt = nowIso();
    this.bus?.emit({ type: 'memory.provider.error', userId, data: { provider, op, message } });
    this.logger?.warn('memory provider error', { provider, op, message });
    return message;
  }

  /** Run one provider call with the per-provider timeout (`memory.external.timeoutMs`); never throws. */
  private async callProvider<T>(p: MemoryProvider, op: ProviderOp, userId: string, fn: (signal: AbortSignal) => Promise<T>): Promise<ProviderResult<T>> {
    const ms = this.config.memory.external.timeoutMs;
    const ac = new AbortController();
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      const value = await Promise.race([
        Promise.resolve().then(() => fn(ac.signal)),
        new Promise<never>((_, reject) => {
          timer = setTimeout(() => {
            ac.abort();
            reject(new Error(`timed out after ${ms} ms`));
          }, ms);
        }),
      ]);
      return { ok: true, value };
    } catch (err) {
      return { ok: false, error: this.providerError(p.name, op, userId, err) };
    } finally {
      clearTimeout(timer);
    }
  }

  private track(p: Promise<unknown>): void {
    const t = p.catch(() => undefined).finally(() => this.inflight.delete(t));
    this.inflight.add(t);
  }

  /** Queue the single retry of a failed write / turn sync (bounded by `memory.external.retryQueueMax`). */
  private enqueueRetry(job: RetryJob): void {
    if (this.retryQueue.length >= this.config.memory.external.retryQueueMax) {
      this.stat(job.provider).dropped++;
      this.providerError(job.provider, job.op, job.userId, 'retry queue full, dropped');
      return;
    }
    this.retryQueue.push(job);
    if (!this.retryTimer) {
      this.retryTimer = setTimeout(() => {
        this.retryTimer = undefined;
        this.track(this.runRetries());
      }, this.config.memory.external.retryDelayMs);
      this.retryTimer.unref?.();
    }
  }

  /** Run every queued retry once. A retry whose provider is no longer active is dropped, never sent. */
  private async runRetries(): Promise<void> {
    const jobs = this.retryQueue.splice(0);
    await Promise.all(
      jobs.map(async (job) => {
        const p = this.activeProvider();
        if (!p || p.name !== job.provider) {
          this.stat(job.provider).dropped++;
          return;
        }
        const r = await this.callProvider(p, job.op, job.userId, job.attempt);
        if (r.ok) job.onOk?.(r.value);
        else this.stat(job.provider).dropped++;
      }),
    );
  }

  /**
   * Wait for in-flight provider writes / syncs / delete propagations and run queued retries now.
   * Used on shutdown and in tests; bounded by the per-call timeout.
   */
  async flush(): Promise<void> {
    while (this.inflight.size || this.retryQueue.length) {
      if (this.inflight.size) await Promise.allSettled([...this.inflight]);
      if (this.retryTimer) {
        clearTimeout(this.retryTimer);
        this.retryTimer = undefined;
      }
      if (this.retryQueue.length) await this.runRetries();
    }
  }

  /** Mirror a stored fact to the active provider: redacted, with context, fire-and-forget. */
  private mirrorWrite(userId: string, fact: Fact, opts: RememberOptions, actor: string): void {
    const p = this.activeProvider();
    if (!p) return;
    const pii = this.config.memory.external.redactPii;
    const out = redactOutbound(fact.content, { pii });
    const tags = opts.tags?.map((t) => redactOutbound(t, { pii }).text);
    const source = opts.source === undefined ? undefined : redactOutbound(opts.source, { pii }).text;
    const meta = { kind: fact.kind, namespace: fact.namespace, scope: fact.scope, tags, source, factId: fact.id };
    const attempt = (signal: AbortSignal) => p.remember(userId, out.text, { ...meta, signal });
    const onOk = (res: unknown) => {
      const externalId = externalIdOf(res);
      if (!externalId) return;
      this.links.set(fact.id, p.name, externalId, userId);
      // Deleted locally while the write was in flight → remove the fresh provider copy too.
      if (!this.facts.get(fact.id)) this.track(this.propagateDelete(userId, fact.id));
    };
    if (this.governed) {
      this.recordAudit({ userId, actor, action: 'provider.write', namespace: fact.namespace, decision: out.redactions ? 'redact' : 'allow', reason: out.redactions ? 'outbound redaction' : '', target: fact.id, redactions: out.redactions, details: { provider: p.name } });
    }
    this.track(
      this.callProvider(p, 'write', userId, attempt).then((r) => {
        if (r.ok) onOk(r.value);
        else this.enqueueRetry({ provider: p.name, op: 'write', userId, attempt, onOk });
      }),
    );
  }

  /**
   * Remove the provider copies of a deleted local fact. A link whose provider is not active (or has
   * no `forget`) or whose delete failed stays behind as a pending delete (see retryPendingDeletes).
   */
  private async propagateDelete(userId: string, factId: string, actor = 'system'): Promise<void> {
    const links = this.links.forFact(factId);
    if (!links.length) return;
    const p = this.activeProvider();
    for (const l of links) {
      if (!p?.forget || p.name !== l.provider) continue;
      const r = await this.callProvider(p, 'forget', userId, (signal) => p.forget!(userId, l.externalId, { match: 'id', signal }));
      if (r.ok) this.links.delete(factId, l.provider);
      if (this.governed) {
        this.recordAudit({ userId, actor, action: 'provider.forget', namespace: this.resolveNamespace(), decision: 'allow', reason: r.ok ? '' : r.error, target: factId, redactions: 0, details: { provider: l.provider, ok: r.ok } });
      }
    }
  }

  /** Retry provider deletes still pending for the active provider (run at startup and on `provider use`). */
  async retryPendingDeletes(limit = 500): Promise<number> {
    const p = this.activeProvider();
    if (!p?.forget) return 0;
    let done = 0;
    for (const l of this.links.pending(p.name, limit)) {
      const r = await this.callProvider(p, 'forget', l.userId, (signal) => p.forget!(l.userId, l.externalId, { match: 'id', signal }));
      if (r.ok) {
        this.links.delete(l.factId, l.provider);
        done++;
      }
    }
    return done;
  }

  /**
   * Hand a completed turn to the active provider (`memory.external.syncTurns`, off by default; only
   * providers implementing `syncTurn`). Recalled memory is fenced out and everything is redacted
   * before it leaves the host. Fire-and-forget with the same single retry as writes.
   */
  syncTurn(userId: string, sessionId: string, messages: ReadonlyArray<{ role: string; content: unknown }>, actor = 'system'): void {
    const ext = this.config.memory.external;
    if (!ext.syncTurns) return;
    const p = this.activeProvider();
    if (!p?.syncTurn) return;
    const turn: MemoryTurnMessage[] = [];
    let redactions = 0;
    for (const m of messages) {
      if ((m.role !== 'user' && m.role !== 'assistant') || typeof m.content !== 'string') continue;
      const r = redactOutbound(stripMemoryFences(m.content), { pii: ext.redactPii });
      if (!r.text.trim()) continue;
      redactions += r.redactions;
      turn.push({ role: m.role, content: r.text });
    }
    if (!turn.length) return;
    if (this.governed) {
      this.recordAudit({ userId, actor, action: 'provider.sync', namespace: this.resolveNamespace(), decision: redactions ? 'redact' : 'allow', reason: redactions ? 'outbound redaction' : '', target: sessionId, redactions, details: { provider: p.name, messages: turn.length } });
    }
    const attempt = (signal: AbortSignal) => p.syncTurn!(userId, sessionId, turn, { signal });
    this.track(
      this.callProvider(p, 'sync', userId, attempt).then((r) => {
        if (!r.ok) this.enqueueRetry({ provider: p.name, op: 'sync', userId, attempt });
      }),
    );
  }

  /** Selection, capabilities, error counts, links and pending deletes of the registered providers. */
  providerStatus(): MemoryProviderStatus {
    const ext = this.config.memory.external;
    const selected = this.selectedProvider();
    const blockedReason = selected ? this.egressCheck?.(selected.name) : undefined;
    const active = selected && !blockedReason ? selected : undefined;
    const state = ext.provider.trim().toLowerCase() === 'none' || !ext.provider.trim() ? 'off' : !selected ? 'missing' : blockedReason ? 'blocked' : 'active';
    return {
      configured: ext.provider,
      active: active?.name ?? null,
      state,
      ...(blockedReason ? { blockedReason } : {}),
      queue: this.retryQueue.length,
      settings: { redactPii: ext.redactPii, maxRecall: ext.maxRecall, timeoutMs: ext.timeoutMs, prefetch: ext.prefetch, syncTurns: ext.syncTurns },
      providers: this.providers.map((p) => {
        const s = this.providerStats.get(p.name);
        return {
          name: p.name,
          active: p === active,
          capabilities: { forget: typeof p.forget === 'function', health: typeof p.health === 'function', syncTurn: typeof p.syncTurn === 'function' },
          errors: s?.errors ?? 0,
          dropped: s?.dropped ?? 0,
          ...(s?.lastError ? { lastError: s.lastError, lastOp: s.lastOp, lastErrorAt: s.lastErrorAt } : {}),
          links: this.links.count(p.name),
          pendingDeletes: this.links.pendingCount(p.name),
        };
      }),
    };
  }

  /** Health of the active provider (only the active one is ever contacted). Undefined when none is active. */
  async providerHealth(): Promise<MemoryProviderHealthResult | undefined> {
    const p = this.activeProvider();
    if (!p) return undefined;
    if (!p.health) return { provider: p.name, ok: true, checked: false };
    const started = Date.now();
    const r = await this.callProvider(p, 'health', 'system', () => p.health!());
    const latencyMs = Date.now() - started;
    if (!r.ok) return { provider: p.name, ok: false, checked: true, detail: r.error, latencyMs };
    const ok = r.value?.ok === true;
    const detail = typeof r.value?.detail === 'string' ? redactOutbound(r.value.detail, { pii: false }).text.slice(0, 300) : undefined;
    if (!ok) this.providerError(p.name, 'health', 'system', detail ?? 'unhealthy');
    return { provider: p.name, ok, checked: true, ...(detail ? { detail } : {}), latencyMs };
  }

  private get governed(): boolean {
    return this.config.memory.governance.mode !== 'off';
  }
  private get strict(): boolean {
    return this.config.memory.governance.mode === 'strict';
  }
  private resolveNamespace(ns?: string): string {
    return ns ?? this.config.memory.namespaces.default;
  }

  /** Record a governed op to the queryable memory ledger AND the tamper-evident global audit log. */
  private recordAudit(e: Omit<MemoryAuditEntry, 'id' | 'createdAt'>): void {
    try {
      this.memoryAudit.record(e);
      this.audit?.record(e.actor, `memory.${e.action}`, e.target ?? '', { namespace: e.namespace, decision: e.decision, reason: e.reason, redactions: e.redactions });
    } catch {
      /* auditing must never break a memory op */
    }
  }

  async remember(userId: string, content: string, opts: RememberOptions = {}): Promise<Fact> {
    const g = this.config.memory.governance;
    const namespace = this.resolveNamespace(opts.namespace);
    const actor = opts.principal?.username ?? 'system';

    // Policy enforcement (strict + enforcePolicy only).
    if (this.strict && g.enforcePolicy && this.policy && opts.principal) {
      const reason = this.policy.check(opts.principal, 'memory.write');
      if (reason) {
        this.recordAudit({ userId, actor, action: 'write', namespace, decision: 'deny', reason, redactions: 0, details: {} });
        throw new MercuryError(`Memory write denied: ${reason}`, 'permission_denied', 'security', 403);
      }
    }
    // Namespace allow-list (strict).
    if (this.strict && this.config.memory.namespaces.allowed.length && !this.config.memory.namespaces.allowed.includes(namespace)) {
      this.recordAudit({ userId, actor, action: 'write', namespace, decision: 'deny', reason: 'namespace not allowed', redactions: 0, details: {} });
      throw new MercuryError(`Memory write denied: namespace "${namespace}" is not in the allowed list`, 'permission_denied', 'security', 403);
    }

    const hook = await this.hooks?.run('memory_write', { userId, content, opts });
    if (hook?.block) throw new Error(`Memory write blocked: ${String(hook.block)}`);

    // PII handling.
    let stored = content;
    let redactions = 0;
    let decision: MemoryAuditEntry['decision'] = 'allow';
    if (this.governed && g.pii.detect) {
      const scan = scanPii(content);
      if (scan.hasPii) {
        if (this.strict && g.pii.block) {
          this.recordAudit({ userId, actor, action: 'write', namespace, decision: 'deny', reason: 'contains PII', redactions: scan.matches.length, details: { types: scan.matches.map((m) => m.type) } });
          throw new MercuryError('Memory write denied: content contains PII', 'pii_blocked', 'security', 403);
        }
        if (g.pii.redact) {
          stored = scan.redacted;
          redactions = scan.matches.length;
          decision = 'redact';
        }
      }
    }

    const fact = await this.facts.add(userId, stored, { kind: opts.kind, scope: opts.scope, namespace, tags: opts.tags, importance: opts.importance, source: opts.source });
    if (opts.curated) this.curated.add(userId, opts.curated, stored);
    this.mirrorWrite(userId, fact, opts, actor);

    // Retention pruning (governed only). Pruned facts are removed from the provider too.
    if (this.governed) {
      const { ttlDays, maxItemsPerNamespace } = this.config.memory.retention;
      if (ttlDays > 0 || maxItemsPerNamespace > 0) {
        this.facts.prune(userId, { namespace, ttlDays, maxItems: maxItemsPerNamespace, onDelete: (id) => this.track(this.propagateDelete(userId, id, actor)) });
      }
    }

    if (this.governed) this.recordAudit({ userId, actor, action: 'write', namespace, decision, reason: decision === 'redact' ? 'PII redacted' : '', target: fact.id, redactions, details: { kind: fact.kind } });
    this.bus?.emit({ type: 'memory.write', userId, data: { id: fact.id, kind: fact.kind, namespace, content: stored.slice(0, 200) } });
    return fact;
  }

  /**
   * Hybrid recall over semantic memory plus the active external provider (redacted query, with
   * timeout). Results are normalised per source, deduplicated, provider hits limited to
   * `memory.external.maxRecall`, and the total capped at k.
   */
  async recall(userId: string, query: string, k = this.config.memory.recallK, scope?: string, opts: RecallOptions = {}): Promise<MemoryItem[]> {
    const g = this.config.memory.governance;
    const namespace = opts.namespace ? this.resolveNamespace(opts.namespace) : undefined;
    const actor = opts.principal?.username ?? 'system';
    if (this.strict && g.enforcePolicy && this.policy && opts.principal) {
      const reason = this.policy.check(opts.principal, 'memory.read');
      if (reason) {
        this.recordAudit({ userId, actor, action: 'read', namespace: namespace ?? 'default', decision: 'deny', reason, redactions: 0, details: {} });
        throw new MercuryError(`Memory read denied: ${reason}`, 'permission_denied', 'security', 403);
      }
    }
    const own: MemoryItem[] = await this.facts.search(userId, query, k, scope, namespace);
    const ext = this.config.memory.external;
    const p = opts.external === false || ext.maxRecall <= 0 ? undefined : this.activeProvider();
    let external: MemoryItem[] = [];
    if (p) {
      const q = redactOutbound(query, { pii: ext.redactPii });
      const r = await this.callProvider(p, 'recall', userId, (signal) => p.recall(userId, q.text, k, { namespace, scope, sessionId: opts.sessionId, signal }));
      if (r.ok && Array.isArray(r.value)) external = r.value.filter((i) => i && typeof i.content === 'string').map((i) => ({ ...i, source: i.source ?? p.name }));
      if (this.governed) {
        this.recordAudit({ userId, actor, action: 'provider.recall', namespace: namespace ?? 'default', decision: q.redactions ? 'redact' : 'allow', reason: r.ok ? '' : r.error, redactions: q.redactions, details: { provider: p.name, hits: external.length, ok: r.ok } });
      }
    }
    // Hide provider copies of local facts that are already in the result or were deleted locally.
    const ownIds = new Set(own.map((i) => i.id));
    const hidden = (item: MemoryItem): boolean => {
      const link = p && typeof item.id === 'string' ? this.links.byExternal(p.name, item.id, userId) : undefined;
      return !!link && (ownIds.has(link.factId) || !this.facts.get(link.factId));
    };
    const merged = p ? mergeRecall(own, [external], k, ext.maxRecall, hidden) : own.slice(0, k);
    if (this.governed) this.recordAudit({ userId, actor, action: 'read', namespace: namespace ?? 'default', decision: 'allow', reason: '', redactions: 0, details: { query: query.slice(0, 120), hits: merged.length } });
    this.bus?.emit({ type: 'memory.recall', userId, data: { query: query.slice(0, 200), hits: merged.length } });
    return merged;
  }

  async forget(userId: string, idOrText: string, opts: RecallOptions = {}): Promise<number> {
    const namespace = this.resolveNamespace(opts.namespace);
    const actor = opts.principal?.username ?? 'system';
    let removed = 0;
    if (this.facts.delete(userId, idOrText)) {
      removed = 1;
      await this.propagateDelete(userId, idOrText, actor);
    } else {
      // Fall back to matching by content.
      const matches = this.facts.list(userId, { limit: 1000 }).filter((f) => f.content.toLowerCase().includes(idOrText.toLowerCase()));
      for (const f of matches) this.facts.delete(userId, f.id);
      const curated = this.curated.remove(userId, 'memory', idOrText) + this.curated.remove(userId, 'user', idOrText);
      await Promise.all(matches.map((f) => this.propagateDelete(userId, f.id, actor)));
      // Provider-side copies Mercury has no id for (e.g. synced turns): ask the provider to forget by text.
      const p = this.activeProvider();
      if (p?.forget) {
        const q = redactOutbound(idOrText, { pii: this.config.memory.external.redactPii });
        const r = await this.callProvider(p, 'forget', userId, (signal) => p.forget!(userId, q.text, { match: 'text', signal }));
        if (this.governed) {
          this.recordAudit({ userId, actor, action: 'provider.forget', namespace, decision: q.redactions ? 'redact' : 'allow', reason: r.ok ? '' : r.error, target: q.text.slice(0, 80), redactions: q.redactions, details: { provider: p.name, match: 'text', ok: r.ok } });
        }
      }
      removed = matches.length + curated;
    }
    if (this.governed) this.recordAudit({ userId, actor, action: 'forget', namespace, decision: 'allow', reason: '', target: idOrText.slice(0, 80), redactions: 0, details: { removed } });
    return removed;
  }

  /** Namespaces this user has memory in, with counts. */
  namespaces(userId: string): Array<{ namespace: string; count: number }> {
    return this.facts.namespaces(userId);
  }

  /** Query the governed-memory audit ledger (newest first). */
  auditLog(opts: MemoryAuditQuery = {}): { entries: MemoryAuditEntry[]; total: number } {
    return this.memoryAudit.query(opts);
  }

  /** Ingest a document into the knowledge store (chunked, embedded, with provenance). */
  async addKnowledge(userId: string, doc: KnowledgeDoc, opts: { namespace?: string; principal?: Principal } = {}): Promise<{ sourceId: string; chunks: number }> {
    const namespace = this.resolveNamespace(opts.namespace);
    const res = await this.knowledge.ingest(userId, doc, {
      namespace,
      chunkChars: this.config.memory.knowledge.chunkChars,
      chunkOverlap: this.config.memory.knowledge.chunkOverlap,
    });
    if (this.governed) this.recordAudit({ userId, actor: opts.principal?.username ?? 'system', action: 'knowledge.ingest', namespace, decision: 'allow', reason: '', target: res.sourceId, redactions: 0, details: { chunks: res.chunks, title: doc.title ?? '' } });
    this.bus?.emit({ type: 'memory.write', userId, data: { kind: 'knowledge', namespace, source: res.sourceId, chunks: res.chunks } });
    return res;
  }

  /**
   * Ingest a *document file* (PDF/DOCX/XLSX/PPTX/MD/TXT/JSON/CSV/HTML) into the knowledge store:
   * resolve bytes → enforce the size cap → resolve+validate MIME (document kinds only) → extract
   * real text (degradation placeholders are rejected, never ingested) → chunk/embed/persist with
   * provenance. Accepts inline `data` (HTTP upload / base64 / Web UI) or a local `path` (CLI, or
   * HTTP only when path-jailed by the caller). Default `sourceId = uri || filename`, so re-ingesting
   * a revised file of the same name replaces its old chunks (idempotent update-by-name).
   *
   * An offline embedding provider does NOT fail the ingest — the underlying ingest() falls back to
   * keyword-only recall (undefined vectors).
   */
  async addKnowledgeFile(
    userId: string,
    input: {
      data?: Buffer;
      path?: string;
      filename: string;
      mime?: string;
      title?: string;
      uri?: string;
      tags?: string[];
    },
    opts: { namespace?: string; principal?: Principal } = {},
  ): Promise<{ sourceId: string; title: string; mime: string; bytes: number; chars: number; chunks: number }> {
    const max = this.config.memory.knowledge.maxIngestBytes;
    const filename = basename(input.filename || input.path || 'document').trim() || 'document';

    // 1) Resolve bytes + enforce the size cap BEFORE reading the whole file where possible.
    let data: Buffer;
    if (input.data) {
      if (input.data.length > max) throw new MercuryError(`Document too large (${input.data.length} > ${max} bytes)`, 'knowledge_too_large', 'memory', 413);
      data = input.data;
    } else if (input.path) {
      let st;
      try {
        st = statSync(input.path);
      } catch {
        throw new MercuryError(`File not found: ${input.path}`, 'knowledge_file_not_found', 'memory', 404);
      }
      if (!st.isFile()) throw new MercuryError(`Not a file: ${input.path}`, 'knowledge_file_not_found', 'memory', 400);
      if (st.size > max) throw new MercuryError(`Document too large (${st.size} > ${max} bytes)`, 'knowledge_too_large', 'memory', 413);
      data = readFileSync(input.path);
    } else {
      throw new MercuryError('Provide either data or path to ingest a document.', 'knowledge_no_input', 'memory', 400);
    }

    // 2) Resolve + validate MIME — only document kinds are allowed.
    const mime = input.mime && input.mime !== 'application/octet-stream' ? input.mime : sniffMime(data, filename);
    if (kindOf(mime) !== 'document') {
      throw new MercuryError(`Unsupported document type "${mime}" (only text documents can be ingested as knowledge).`, 'knowledge_unsupported_type', 'memory', 415);
    }

    // 3) Extract text. The extractor shells out to pdftotext/unzip (which need a real path), so when
    //    only bytes are given write a temp file and ALWAYS unlink it in finally, even on throw.
    let tmp: string | undefined;
    let result;
    try {
      let extractPath = input.path;
      if (!extractPath) {
        const dir = mkdtempSync(join(tmpdir(), 'mercury-kn-'));
        tmp = join(dir, filename.replace(/[^\w.-]/g, '_').slice(-120) || 'document');
        writeFileSync(tmp, data);
        extractPath = tmp;
      }
      result = await extractDocument(extractPath, mime);
    } finally {
      if (tmp) rmSync(tmp, { recursive: true, force: true });
    }
    if (!result.ok) {
      throw new MercuryError(`Could not extract text from "${filename}": ${result.reason}`, 'knowledge_extract_failed', 'memory', 422);
    }

    // 4) Ingest the extracted text through the normal knowledge path (chunk/embed/persist).
    const sourceId = input.uri || filename;
    const res = await this.addKnowledge(
      userId,
      { sourceId, title: input.title || filename, uri: input.uri, content: result.text, tags: input.tags },
      opts,
    );
    return { sourceId: res.sourceId, title: input.title || filename, mime, bytes: data.length, chars: result.text.length, chunks: res.chunks };
  }

  /**
   * Resolve a server-side ingest path against the configured jail dir (`memory.knowledge.ingestDir`)
   * with realpath containment. Returns the real absolute path when allowed, or throws. Used by the
   * HTTP layer, which must NEVER accept an arbitrary server path. Returns undefined-safe errors.
   */
  resolveIngestPath(path: string): string {
    const jail = this.config.memory.knowledge.ingestDir;
    if (!jail) throw new MercuryError('Server-side path ingest is disabled (set memory.knowledge.ingestDir).', 'knowledge_path_forbidden', 'memory', 403);
    let jailReal: string;
    let real: string;
    try {
      jailReal = realpathSync(resolve(jail));
    } catch {
      throw new MercuryError('Configured ingestDir does not exist.', 'knowledge_path_forbidden', 'memory', 403);
    }
    try {
      real = realpathSync(resolve(path));
    } catch {
      throw new MercuryError(`File not found: ${path}`, 'knowledge_file_not_found', 'memory', 404);
    }
    if (real !== jailReal && !real.startsWith(jailReal + sep)) {
      throw new MercuryError('Path is outside the allowed ingest directory.', 'knowledge_path_forbidden', 'memory', 403);
    }
    return real;
  }

  /** Search the knowledge store, returning passages with provenance. */
  async searchKnowledge(userId: string, query: string, k = this.config.memory.knowledge.recallK, opts: { namespace?: string } = {}): Promise<KnowledgeChunk[]> {
    const namespace = opts.namespace ? this.resolveNamespace(opts.namespace) : undefined;
    return this.knowledge.search(userId, query, k, namespace);
  }

  /** FTS search over past sessions, optionally summarised by the LLM. */
  async searchSessions(userId: string, query: string, opts: { limit?: number; summarize?: boolean } = {}): Promise<{ hits: SessionHit[]; summary?: string }> {
    const hits = this.episodic.search(userId, query, opts.limit ?? 10);
    if (!opts.summarize || !hits.length || !this.summarizer) return { hits };
    try {
      const text = hits.map((h) => `[${h.createdAt.slice(0, 10)} · ${h.title}] ${h.snippet}`).join('\n');
      return { hits, summary: await this.summarizer(userId, query, text) };
    } catch (err) {
      return { hits, summary: `(summary unavailable: ${errorMessage(err)})` };
    }
  }

  /** Memory section of the system prompt: curated files, user model, relevant facts, knowledge, context engines. */
  async buildContext(userId: string, sessionId: string, query: string): Promise<string> {
    const parts: string[] = [];
    const mem = this.curated.read(userId, 'memory').trim();
    const usr = this.curated.read(userId, 'user').trim();
    if (mem && mem !== '# MEMORY') parts.push(`## Your notes (MEMORY.md)\n${mem.replace(/^# MEMORY\n?/, '')}`);
    if (usr && usr !== '# USER') parts.push(`## About the user (USER.md)\n${usr.replace(/^# USER\n?/, '')}`);
    if (this.config.reflection.userModel) {
      const traits = this.userModel.summary(userId);
      if (traits) parts.push(`## User model (learned traits)\n${traits}`);
    }
    // With an active provider, recalled memory is fenced so turn sync can strip it (context fencing).
    const provider = this.activeProvider();
    const prefetch = this.config.memory.external.prefetch;
    const fence = (block: string) => (provider ? fenceMemory(block) : block);
    if (query.trim()) {
      const recalled = await this.recall(userId, query, undefined, undefined, { external: prefetch, sessionId }).catch(() => []);
      if (recalled.length) parts.push(fence(`## Possibly relevant memories\n${recalled.map((r) => `- (${r.kind ?? 'memory'}) ${r.content}`).join('\n')}`));
      if (this.config.memory.knowledge.enabled) {
        const grounded = await this.searchKnowledge(userId, query).catch(() => []);
        if (grounded.length) {
          parts.push(
            `## Grounding knowledge (cite sources)\n${grounded
              .map((g) => `- ${g.content}\n  (source: ${g.title || g.sourceId}${g.uri ? ` <${g.uri}>` : ''} · ${g.chunkRef})`)
              .join('\n')}`,
          );
        }
      }
    }
    for (const e of this.engines) {
      if (e.provider) {
        // Provider prefetch: only for the active provider, with a redacted query and the timeout.
        if (!provider || !prefetch || e.provider.toLowerCase() !== provider.name.toLowerCase()) continue;
        const q = redactOutbound(query, { pii: this.config.memory.external.redactPii }).text;
        const r = await this.callProvider(provider, 'prefetch', userId, () => e.contribute({ userId, sessionId, query: q }));
        const extra = r.ok && typeof r.value === 'string' ? r.value.trim() : '';
        if (extra) parts.push(fenceMemory(extra));
        continue;
      }
      const extra = await e.contribute({ userId, sessionId, query }).catch(() => '');
      if (extra.trim()) parts.push(extra.trim());
    }
    return parts.join('\n\n');
  }
}
