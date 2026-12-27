/**
 * Registry + persistence for self-extending tools.
 *
 * {@link SynthRegistry} is the PURE in-memory store of {@link SynthesizedToolRecord}s with the
 * approval lifecycle (pending → approved / denied). The fs helpers below persist an APPROVED tool as
 * a polyglot tool folder (`tool.json` + the implementation) plus a sidecar metadata file, so the
 * capability survives restarts: the existing polyglot loader (`registerPolyglotTools`) picks it up,
 * runs it OUT-OF-PROCESS behind the sandbox boundary (scrubbed env, no network unless declared,
 * timeout, fingerprint-pinned), and NEVER eval's it in the main runtime.
 *
 * The registry itself does no IO; persistence is done by the fs helpers, which the runtime calls.
 */
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { CapabilityManifest, SynthesizedToolDraft, SynthesizedToolRecord } from './types.js';

/** The sidecar metadata filename written next to a persisted tool folder. */
export const SYNTH_META_FILE = '.synth.json';

/** Pure in-memory registry of synthesized tool records. */
export class SynthRegistry {
  private readonly records = new Map<string, SynthesizedToolRecord>();

  add(record: SynthesizedToolRecord): void {
    this.records.set(record.id, record);
  }

  get(id: string): SynthesizedToolRecord | undefined {
    return this.records.get(id);
  }

  /** Look up by the tool's slug name (first match). */
  byName(name: string): SynthesizedToolRecord | undefined {
    return [...this.records.values()].find((r) => r.draft.name === name);
  }

  list(filter?: { approval?: SynthesizedToolRecord['approval'] }): SynthesizedToolRecord[] {
    const all = [...this.records.values()];
    const filtered = filter?.approval ? all.filter((r) => r.approval === filter.approval) : all;
    return filtered.sort((a, b) => (a.provenance.createdAt < b.provenance.createdAt ? 1 : -1));
  }

  has(id: string): boolean {
    return this.records.has(id);
  }

  remove(id: string): boolean {
    return this.records.delete(id);
  }

  clear(): void {
    this.records.clear();
  }

  /** Transition a record to approved. Returns the record, or undefined if unknown. */
  approve(id: string, by: string, at: string): SynthesizedToolRecord | undefined {
    const r = this.records.get(id);
    if (!r) return undefined;
    r.approval = 'approved';
    r.decidedBy = by;
    r.decidedAt = at;
    return r;
  }

  /** Transition a record to denied. */
  deny(id: string, by: string, at: string): SynthesizedToolRecord | undefined {
    const r = this.records.get(id);
    if (!r) return undefined;
    r.approval = 'denied';
    r.decidedBy = by;
    r.decidedAt = at;
    return r;
  }

  /** Increment the invocation counter (audit); returns the new count or undefined. */
  recordInvocation(id: string): number | undefined {
    const r = this.records.get(id);
    if (!r) return undefined;
    r.invocations += 1;
    return r.invocations;
  }
}

// ─────────────────────────────── polyglot mapping (pure) ───────────────────────────────

/** The polyglot `command` array for a draft's runtime (the entry script filename is fixed). */
export function runtimeCommand(draft: SynthesizedToolDraft): { command: string[]; file: string } {
  if (draft.runtime === 'python') return { command: ['python3', 'main.py'], file: 'main.py' };
  return { command: ['node', 'main.mjs'], file: 'main.mjs' };
}

/**
 * Build the polyglot `tool.json` for an approved synthesized tool. The capability manifest maps onto
 * the polyglot sandbox controls: network on/off, workdir mounted read-only only when the tool needs
 * filesystem (else 'none'), and a risk derived from the privileges requested.
 */
export function buildToolManifest(
  draft: SynthesizedToolDraft,
  limits: { timeoutMs: number; maxOutputChars?: number },
): Record<string, unknown> {
  const { command } = runtimeCommand(draft);
  const cap = draft.capabilities;
  const risk = cap.shell ? 'dangerous' : cap.network === 'allow' || cap.filesystem ? 'moderate' : 'safe';
  return {
    name: draft.name,
    description: draft.description,
    toolset: 'synth',
    risk,
    parameters: draft.parameters,
    command,
    timeoutMs: limits.timeoutMs,
    ...(limits.maxOutputChars ? { maxOutputChars: limits.maxOutputChars } : {}),
    untrustedOutput: true,
    network: cap.network === 'allow',
    workdir: cap.filesystem ? 'rw' : 'none',
  };
}

// ─────────────────────────────── fs persistence layer ───────────────────────────────

/**
 * Persist an APPROVED tool to `<baseDir>/<name>/`: writes `tool.json`, the implementation file and a
 * `.synth.json` sidecar with the full provenance/validation metadata. Returns the folder path.
 * Refuses to write a non-approved record.
 */
export function persistToolFolder(baseDir: string, record: SynthesizedToolRecord, limits: { timeoutMs: number; maxOutputChars?: number }): string {
  if (record.approval !== 'approved') throw new Error(`refusing to persist non-approved tool "${record.draft.name}" (${record.approval})`);
  const dir = join(baseDir, record.draft.name);
  mkdirSync(dir, { recursive: true });
  const { file } = runtimeCommand(record.draft);
  writeFileSync(join(dir, 'tool.json'), JSON.stringify(buildToolManifest(record.draft, limits), null, 2));
  writeFileSync(join(dir, file), record.draft.code);
  writeFileSync(join(dir, SYNTH_META_FILE), JSON.stringify(record, null, 2));
  return dir;
}

/** Remove a persisted tool folder (used on deny-after-approve or cleanup). */
export function removeToolFolder(baseDir: string, name: string): void {
  const dir = join(baseDir, name);
  if (existsSync(dir)) rmSync(dir, { recursive: true, force: true });
}

/** Load every persisted synthesized-tool record from `<baseDir>/<*>/.synth.json`. */
export function loadPersistedRecords(baseDir: string): SynthesizedToolRecord[] {
  const out: SynthesizedToolRecord[] = [];
  if (!existsSync(baseDir)) return out;
  for (const entry of readdirSync(baseDir)) {
    const metaPath = join(baseDir, entry, SYNTH_META_FILE);
    if (!existsSync(metaPath)) continue;
    try {
      out.push(JSON.parse(readFileSync(metaPath, 'utf8')) as SynthesizedToolRecord);
    } catch {
      /* skip corrupt metadata — never crash startup on one bad folder */
    }
  }
  return out;
}

// ─────────────────────────────── pending drafts (v5.13.0) ───────────────────────────────
// A PENDING draft used to live only in memory, so `mercury selfextend synthesize` followed by
// `mercury selfextend approve <id>` (two processes) could never work, and a server restart silently
// dropped every draft awaiting review. Pending drafts are now kept as plain JSON DATA files in
// `<baseDir>/.pending/<id>.json`. They are never executable: there is no tool.json, so the polyglot
// loader skips the folder, and a draft still has to pass the normal approve path before it can run.

/** Sub-folder (inside the synth dir) holding pending drafts as data-only JSON files. */
export const SYNTH_PENDING_DIR = '.pending';

function pendingFile(baseDir: string, id: string): string {
  return join(baseDir, SYNTH_PENDING_DIR, `${id.replace(/[^A-Za-z0-9_-]/g, '_')}.json`);
}

/** Write (or rewrite) a pending draft. Non-pending records are ignored. */
export function persistPendingRecord(baseDir: string, record: SynthesizedToolRecord): void {
  if (record.approval !== 'pending') return;
  mkdirSync(join(baseDir, SYNTH_PENDING_DIR), { recursive: true });
  writeFileSync(pendingFile(baseDir, record.id), JSON.stringify(record, null, 2));
}

/** Remove a pending draft file (after approve / deny / delete). */
export function removePendingRecord(baseDir: string, id: string): void {
  const f = pendingFile(baseDir, id);
  if (existsSync(f)) rmSync(f, { force: true });
}

/** Load every pending draft from `<baseDir>/.pending/*.json` (corrupt files are skipped). */
export function loadPendingRecords(baseDir: string): SynthesizedToolRecord[] {
  const dir = join(baseDir, SYNTH_PENDING_DIR);
  const out: SynthesizedToolRecord[] = [];
  if (!existsSync(dir)) return out;
  for (const entry of readdirSync(dir)) {
    if (!entry.endsWith('.json')) continue;
    try {
      const r = JSON.parse(readFileSync(join(dir, entry), 'utf8')) as SynthesizedToolRecord;
      if (r && r.approval === 'pending' && r.id && r.draft?.name) out.push(r);
    } catch {
      /* skip corrupt draft — never crash startup on one bad file */
    }
  }
  return out;
}

/**
 * A {@link SynthRegistry} that also keeps PENDING drafts on disk (data only). Approved tools are
 * still persisted by the runtime via {@link persistToolFolder}; this class only mirrors the pending
 * set so a draft survives a restart and can be approved from another process (CLI → server).
 */
export class PersistentSynthRegistry extends SynthRegistry {
  constructor(private readonly baseDir: string) {
    super();
  }

  /** Hydrate without rewriting files. */
  hydrate(record: SynthesizedToolRecord): void {
    super.add(record);
  }

  override add(record: SynthesizedToolRecord): void {
    super.add(record);
    if (record.approval === 'pending') persistPendingRecord(this.baseDir, record);
    else removePendingRecord(this.baseDir, record.id);
  }

  override remove(id: string): boolean {
    removePendingRecord(this.baseDir, id);
    return super.remove(id);
  }

  override approve(id: string, by: string, at: string): SynthesizedToolRecord | undefined {
    const r = super.approve(id, by, at);
    if (r) removePendingRecord(this.baseDir, id);
    return r;
  }

  override deny(id: string, by: string, at: string): SynthesizedToolRecord | undefined {
    const r = super.deny(id, by, at);
    if (r) removePendingRecord(this.baseDir, id);
    return r;
  }

  /** Re-write a pending draft after an in-place edit (e.g. a new description). */
  touch(id: string): void {
    const r = this.get(id);
    if (r) persistPendingRecord(this.baseDir, r);
  }
}

/** Hydrate a registry from disk: approved tool folders plus pending drafts (v5.13.0). */
export function loadRegistry(baseDir: string): PersistentSynthRegistry {
  const reg = new PersistentSynthRegistry(baseDir);
  for (const r of loadPersistedRecords(baseDir)) reg.hydrate(r);
  for (const r of loadPendingRecords(baseDir)) if (!reg.has(r.id)) reg.hydrate(r);
  return reg;
}

/** Re-export for callers wiring the manifest mapping. */
export type { CapabilityManifest };
