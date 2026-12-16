/**
 * Self-extending tools: PENDING drafts survive a process boundary (v5.13.0, GAPS §2bm).
 *
 * Found in a live check: `mercury selfextend synthesize ...` created a pending draft that lived only
 * in memory, so the documented next step `mercury selfextend approve <id>` (a new process) always
 * failed with "no synthesized tool", and a server restart dropped every draft awaiting review.
 * Pending drafts are now data-only JSON files in `<synthDir>/.pending/`; they are never executable
 * (no tool.json, so the polyglot loader ignores them) and still need the normal approve path.
 */
import { existsSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, it, expect } from 'vitest';
import {
  emptyManifest,
  loadPendingRecords,
  loadRegistry,
  persistToolFolder,
  SYNTH_PENDING_DIR,
  type SynthesizedToolRecord,
} from '@mercury/core';
import { loadPolyglotTools } from '@mercury/tools';

function record(over: Partial<SynthesizedToolRecord> = {}): SynthesizedToolRecord {
  return {
    id: 'synth_abc123',
    draft: {
      name: 'c_to_f',
      description: 'Celsius to Fahrenheit',
      parameters: { type: 'object', properties: { c: { type: 'number' } }, required: ['c'] },
      runtime: 'python',
      code: 'import sys, json\nprint(json.dumps({"content": "ok", "isError": False}))\n',
      test: 'print("ok")\n',
      capabilities: emptyManifest(),
    },
    provenance: { actor: 'system', gapKey: 'c_to_f', trigger: '', author: 'llm', createdAt: '2026-12-16T00:00:00Z' },
    validation: { ok: true, stage: 'passed', errors: [] },
    approval: 'pending',
    invocations: 0,
    ...over,
  };
}

function withDir(fn: (dir: string) => void): void {
  const dir = mkdtempSync(join(tmpdir(), 'mercury-synth-pending-'));
  try {
    fn(dir);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

describe('self-extend: pending drafts persist across processes', () => {
  it('a draft added in one "process" is visible after re-loading the registry', () => {
    withDir((dir) => {
      loadRegistry(dir).add(record());
      const reloaded = loadRegistry(dir);
      expect(reloaded.get('synth_abc123')?.approval).toBe('pending');
      expect(reloaded.list({ approval: 'pending' })).toHaveLength(1);
    });
  });

  it('approve / deny / remove clear the pending file', () => {
    withDir((dir) => {
      const a = loadRegistry(dir);
      a.add(record({ id: 'synth_a' }));
      a.add(record({ id: 'synth_b', draft: { ...record().draft, name: 'b_tool' } }));
      a.add(record({ id: 'synth_c', draft: { ...record().draft, name: 'c_tool' } }));
      expect(loadPendingRecords(dir)).toHaveLength(3);
      a.approve('synth_a', 'alice', '2026-12-16T01:00:00Z');
      a.deny('synth_b', 'alice', '2026-12-16T01:00:00Z');
      a.remove('synth_c');
      expect(loadPendingRecords(dir)).toHaveLength(0);
    });
  });

  it('a draft approved in a second process is persisted as a tool folder and no longer pending', () => {
    withDir((dir) => {
      loadRegistry(dir).add(record());
      const second = loadRegistry(dir);
      const r = second.approve('synth_abc123', 'cli', '2026-12-16T02:00:00Z')!;
      persistToolFolder(dir, r, { timeoutMs: 1000 });
      const third = loadRegistry(dir);
      expect(third.get('synth_abc123')?.approval).toBe('approved');
      expect(loadPendingRecords(dir)).toHaveLength(0);
    });
  });

  it('touch() re-writes an edited pending draft', () => {
    withDir((dir) => {
      const a = loadRegistry(dir);
      a.add(record());
      a.get('synth_abc123')!.draft.description = 'edited';
      a.touch('synth_abc123');
      expect(loadRegistry(dir).get('synth_abc123')?.draft.description).toBe('edited');
    });
  });

  it('pending drafts are never loaded as runnable tools and corrupt files are skipped', () => {
    withDir((dir) => {
      loadRegistry(dir).add(record());
      writeFileSync(join(dir, SYNTH_PENDING_DIR, 'broken.json'), '{not json');
      expect(readdirSync(join(dir, SYNTH_PENDING_DIR))).toHaveLength(2);
      expect(loadPendingRecords(dir)).toHaveLength(1);
      expect(loadPolyglotTools([dir]).tools).toHaveLength(0);
      expect(existsSync(join(dir, 'c_to_f'))).toBe(false);
    });
  });
});
