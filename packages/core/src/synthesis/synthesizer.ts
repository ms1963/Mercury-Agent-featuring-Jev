/**
 * The self-extending-tools orchestrator.
 *
 * Ties the pieces together behind the master kill-switch:
 *   recordMiss()  — feed a tool-miss into the gap tracker; returns whether the threshold is reached.
 *   synthesize()  — author → validate → repair → create a PENDING record (never auto-runs); audited.
 *   approve()/deny() — human/policy gate for first run; approval required unless policy.autoApprove.
 *
 * When the feature is disabled, EVERY entry point is a hard no-op that refuses clearly (so a stray
 * call can never synthesize, approve or run a tool). All effects (LLM, validation, audit, clock, ids)
 * are injected, so the whole flow is unit-testable offline.
 */
import { buildAuthoringPrompt, buildRepairPrompt, parseDraft, parseImpossible, type AuthoringRequest } from './authoring.js';
import { GapTracker } from './gap-detector.js';
import { checkManifest, hostAllowed } from './policy.js';
import { SynthRegistry } from './registry.js';
import { validateDraft, type ValidatorDeps } from './validation.js';
import type {
  SynthAuditSink,
  SynthBlocked,
  SynthClock,
  SynthesisPolicy,
  SynthesizedToolDraft,
  SynthesizedToolRecord,
  SynthIdGen,
  SynthLlmRunner,
  ValidationResult,
} from './types.js';

export interface SynthesizerDeps {
  policy: SynthesisPolicy;
  llm: SynthLlmRunner;
  validator: ValidatorDeps;
  /** Existing gap tracker (shared with the live runtime) or a fresh one. */
  tracker?: GapTracker;
  /** Existing registry (hydrated from disk) or a fresh one. */
  registry?: SynthRegistry;
  audit?: SynthAuditSink;
  clock?: SynthClock;
  idGen?: SynthIdGen;
}

/** The disabled-feature refusal, surfaced to the caller (localized at the CLI/UI boundary). */
export const SYNTH_DISABLED = 'self-extending tools are disabled (selfExtension.enabled = false)';

/** Outcome of a synthesize() attempt. */
export type SynthesizeOutcome =
  | { ok: true; record: SynthesizedToolRecord }
  | {
      ok: false;
      reason: string;
      record?: SynthesizedToolRecord;
      /** Set when only the policy (or a missing key) stands in the way, with what would be needed. */
      blocked?: SynthBlocked;
    };

/** What to build. Only `capability` is required. */
export interface SynthesizeInput {
  capability: string;
  context?: string;
  actor?: string;
  /** Precise requirements for the author. */
  spec?: string;
  /** Real cases the tool has to handle. */
  examples?: string[];
  /** Tools that exist already; the new tool may not repeat them or take one of their names. */
  existingTools?: { name: string; description: string }[];
  /** Programs and libraries available where the tool runs. */
  environment?: string;
  /** Stable key of the gap (default: derived from the capability). */
  gapKey?: string;
  /** Keep the tool pending even when the policy approves validated tools automatically. */
  holdForApproval?: boolean | ((draft: SynthesizedToolDraft) => boolean);
  /** Progress messages for a waiting caller. */
  onProgress?: (message: string) => void;
}

const MAX_REPAIRS = 5;

/** The error text an author needs to repair a draft: the stage, the reasons and the real output. */
function problemText(v: ValidationResult): string {
  const out = v.stage === 'compile' ? v.compileOutput : v.stage === 'test' ? v.testOutput : v.stage === 'protocol' ? v.protocolOutput : undefined;
  return [`Stage "${v.stage}": ${v.errors.join('; ')}`, ...(out ? ['Output:', out.slice(-4000)] : [])].join('\n');
}

export class Synthesizer {
  readonly tracker: GapTracker;
  readonly registry: SynthRegistry;
  private readonly clock: SynthClock;
  private readonly idGen: SynthIdGen;
  private readonly audit: SynthAuditSink;

  constructor(private readonly deps: SynthesizerDeps) {
    this.clock = deps.clock ?? (() => new Date().toISOString());
    this.idGen = deps.idGen ?? (() => `synth_${Math.random().toString(36).slice(2, 10)}`);
    this.audit = deps.audit ?? (() => undefined);
    this.tracker = deps.tracker ?? new GapTracker(this.clock);
    this.registry = deps.registry ?? new SynthRegistry();
  }

  get policy(): SynthesisPolicy {
    return this.deps.policy;
  }

  isEnabled(): boolean {
    return this.deps.policy.enabled === true;
  }

  /**
   * Record a tool-miss. Returns `{ triggered }` indicating whether the gap has now crossed the
   * threshold and synthesis should be offered/attempted. A hard no-op when disabled.
   */
  recordMiss(capability: string, context = ''): { triggered: boolean; count: number } {
    if (!this.isEnabled()) return { triggered: false, count: 0 };
    const miss = this.tracker.record(capability, context);
    const triggered = this.tracker.shouldTrigger(capability, this.deps.policy.missThreshold);
    if (triggered) this.audit('synth.gap_triggered', miss.key, { count: miss.count, threshold: this.deps.policy.missThreshold });
    return { triggered, count: miss.count };
  }

  /**
   * Run the full synthesis flow for a capability: author a draft and validate it (manifest, compile,
   * test, example call). A draft that fails goes back to the author together with the error, up to
   * `policy.maxRepairs` times. On success the record is PENDING, or approved iff policy.autoApprove
   * (and not held back). Returns the record, a failure reason, or what the policy would have to
   * allow. A hard no-op when disabled.
   */
  async synthesize(input: SynthesizeInput): Promise<SynthesizeOutcome> {
    if (!this.isEnabled()) return { ok: false, reason: SYNTH_DISABLED };
    const actor = input.actor ?? 'system';
    const context = input.context ?? this.tracker.get(input.capability)?.lastContext ?? '';
    const gapKey = input.gapKey ?? this.tracker.get(input.capability)?.key ?? input.capability;

    const req: AuthoringRequest = {
      capability: input.capability,
      context,
      allowedRuntimes: this.deps.policy.runtimes,
      grantable: {
        filesystem: this.deps.policy.allowFilesystem,
        network: this.deps.policy.allowNetwork,
        hosts: this.deps.policy.allowedHosts,
        shell: this.deps.policy.allowShell,
      },
      timeoutMs: this.deps.policy.timeoutMs,
      ...(input.spec ? { spec: input.spec } : {}),
      ...(input.examples?.length ? { examples: input.examples } : {}),
      ...(input.existingTools?.length ? { existingTools: input.existingTools } : {}),
      ...(input.environment ? { environment: input.environment } : {}),
    };
    // Names of other tools are taken. An earlier unfinished draft of the same gap may be replaced.
    const taken = new Set((input.existingTools ?? []).map((t) => t.name));
    for (const r of this.registry.list()) if (r.approval === 'approved') taken.add(r.draft.name);

    const maxRepairs = Math.min(MAX_REPAIRS, Math.max(0, Math.floor(this.deps.policy.maxRepairs ?? 0)));
    let prompt = buildAuthoringPrompt(req);
    let draft: SynthesizedToolDraft | undefined;
    let validation: ValidationResult | undefined;
    let invalid: string[] = [];
    let rounds = 0;
    for (let round = 0; round <= maxRepairs; round += 1) {
      let raw: string;
      input.onProgress?.(round === 0 ? 'writing the tool' : `repairing the tool (attempt ${round + 1})`);
      try {
        raw = await this.deps.llm(prompt);
      } catch (err) {
        const reason = `authoring failed: ${err instanceof Error ? err.message : String(err)}`;
        this.audit('synth.author_failed', gapKey, { reason });
        // A draft from an earlier round is kept for review even when the repair call failed.
        if (!draft) return { ok: false, reason };
        break;
      }
      rounds = round + 1;
      const impossible = parseImpossible(raw);
      if (impossible) {
        this.audit('synth.blocked', gapKey, { reason: impossible.reason, needs: impossible.needs });
        this.tracker.reset(input.capability);
        return { ok: false, reason: `cannot be built within the current limits: ${impossible.reason}`, blocked: impossible };
      }
      const parsed = parseDraft(raw);
      let problem: string;
      if (!parsed.ok) {
        invalid = parsed.errors;
        problem = `The answer could not be read: ${parsed.errors.join('; ')}`;
      } else {
        draft = parsed.draft;
        input.onProgress?.(`checking ${draft.name}`);
        validation = await validateDraft(draft, this.deps.policy, this.deps.validator, taken);
        if (validation.ok) break;
        problem = problemText(validation);
      }
      if (round < maxRepairs) {
        this.audit('synth.repair', draft?.name ?? gapKey, { gapKey, round: round + 1, stage: parsed.ok ? validation?.stage : 'parse' });
        prompt = buildRepairPrompt(req, { previous: raw, problem });
      }
    }

    if (!draft || !validation) {
      this.audit('synth.author_invalid', gapKey, { errors: invalid });
      return { ok: false, reason: `author output invalid: ${invalid.join('; ')}` };
    }

    const hold = typeof input.holdForApproval === 'function' ? input.holdForApproval(draft) : input.holdForApproval === true;
    const autoApprove = this.deps.policy.autoApprove && validation.ok && !hold;
    const record: SynthesizedToolRecord = {
      id: this.idGen(),
      draft,
      provenance: {
        actor,
        gapKey,
        trigger: context.slice(0, 500),
        author: 'llm',
        createdAt: this.clock(),
      },
      validation,
      approval: autoApprove ? 'approved' : 'pending',
      invocations: 0,
      rounds,
      ...(autoApprove ? { decidedBy: 'policy.autoApprove', decidedAt: this.clock() } : {}),
    };
    // Only the newest failed draft of a gap is worth keeping for review.
    for (const old of this.registry.list({ approval: 'pending' })) if (old.provenance.gapKey === gapKey && !old.validation.ok) this.registry.remove(old.id);
    this.registry.add(record);
    // Clear the counter so the same gap doesn't immediately re-trigger another synthesis.
    this.tracker.reset(input.capability);

    if (!validation.ok) {
      this.audit('synth.rejected', draft.name, { id: record.id, stage: validation.stage, errors: validation.errors });
      const blocked = validation.stage === 'manifest' ? this.missingGrants(draft) : undefined;
      return { ok: false, reason: `validation failed at ${validation.stage}: ${validation.errors.join('; ')}`, record, ...(blocked ? { blocked } : {}) };
    }
    this.audit('synth.created', draft.name, {
      id: record.id,
      approval: record.approval,
      capabilities: draft.capabilities,
      gapKey,
      rounds,
    });
    return { ok: true, record };
  }

  /** What the policy would have to grant for this draft; undefined when it already grants everything. */
  private missingGrants(draft: SynthesizedToolDraft): SynthBlocked | undefined {
    const check = checkManifest(draft.capabilities, this.deps.policy);
    if (check.ok) return undefined;
    const p = this.deps.policy;
    const c = draft.capabilities;
    const hosts = c.network === 'allow' ? c.hosts.filter((h) => !hostAllowed(h, p.allowedHosts)) : [];
    return {
      reason: check.violations.join('; '),
      needs: {
        ...(c.filesystem && !p.allowFilesystem ? { filesystem: true } : {}),
        ...(c.network === 'allow' && !p.allowNetwork ? { network: true } : {}),
        ...(c.shell && !p.allowShell ? { shell: true } : {}),
        ...(hosts.length ? { hosts } : {}),
      },
    };
  }

  /** Approve a pending tool for first execution. Hard no-op when disabled. */
  approve(id: string, by = 'admin'): { ok: boolean; reason?: string; record?: SynthesizedToolRecord } {
    if (!this.isEnabled()) return { ok: false, reason: SYNTH_DISABLED };
    const existing = this.registry.get(id);
    if (!existing) return { ok: false, reason: `no synthesized tool "${id}"` };
    if (existing.approval === 'denied') return { ok: false, reason: `tool "${id}" was denied and cannot be approved; re-synthesize instead` };
    if (!existing.validation.ok) return { ok: false, reason: `tool "${id}" failed validation (${existing.validation.stage}) and cannot be approved` };
    // Re-check the manifest against the CURRENT policy at approval time (policy may have tightened).
    const recheck = checkManifest(existing.draft.capabilities, this.deps.policy);
    if (!recheck.ok) return { ok: false, reason: `tool "${id}" requests capabilities no longer permitted: ${recheck.violations.join('; ')}` };
    const record = this.registry.approve(id, by, this.clock());
    this.audit('synth.approved', record!.draft.name, { id, by });
    return { ok: true, record };
  }

  /** Deny a tool (it can never run). Hard no-op when disabled. */
  deny(id: string, by = 'admin'): { ok: boolean; reason?: string; record?: SynthesizedToolRecord } {
    if (!this.isEnabled()) return { ok: false, reason: SYNTH_DISABLED };
    const existing = this.registry.get(id);
    if (!existing) return { ok: false, reason: `no synthesized tool "${id}"` };
    const record = this.registry.deny(id, by, this.clock());
    this.audit('synth.denied', record!.draft.name, { id, by });
    return { ok: true, record };
  }

  /** List synthesized tool records (optionally filtered by approval state). */
  list(approval?: SynthesizedToolRecord['approval']): SynthesizedToolRecord[] {
    return this.registry.list(approval ? { approval } : undefined);
  }

  /** The gaps tracked so far (most-missed first). */
  gaps(): ReturnType<GapTracker['list']> {
    return this.tracker.list();
  }
}
