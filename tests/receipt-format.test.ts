/**
 * v5.16.0 Earned Autonomy, Web UI: the pure helpers in receipt-format.js that drive the run-receipt
 * card under agent replies and the Settings → Autonomy panel. The DOM wiring in chat.js and
 * panels-settings.js is covered by source-level guards (no jsdom in this suite), plus a check that
 * every i18n key the helpers and the wiring use exists in both locales.
 */
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

import {
  approvalLabel,
  autonomyIncidentText,
  autonomyProgressText,
  canUndo,
  formatReceiptMoney,
  localStamp,
  outcomeLabel,
  pinChoices,
  policyDecisionText,
  policyDecisions,
  receiptCostText,
  receiptRows,
  receiptSummaryText,
  shortHash,
  statusLabel,
  trackedTools,
  undoHasConflicts,
  undoResultLines,
  verifyText,
} from '../packages/server/public/js/receipt-format.js';

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, '..');
const publicJs = join(root, 'packages', 'server', 'public', 'js');
const readJs = (f: string) => readFileSync(join(publicJs, f), 'utf8');
const locale = (l: string) => JSON.parse(readFileSync(join(root, 'locales', `${l}.json`), 'utf8')) as Record<string, Record<string, string>>;

/** Fallback-returning `t` so the composed text depends only on the code. */
const t = (_k: string, fb: string) => fb;

const receipt = {
  id: 'r_ab12cd',
  actions: [
    { seq: 1, tool: 'read_file', risk: 'safe', state: 'green', outcome: 'ok', approval: { asked: false, decision: 'allowed' }, reversible: false, level: 1 },
    { seq: 2, tool: 'write_file', risk: 'moderate', state: 'yellow', outcome: 'ok', approval: { asked: true, decision: 'approved', approver: 'alice' }, reversible: true, level: 2, policyRule: 'review-writes' },
    { seq: 3, tool: 'shell', risk: 'dangerous', outcome: 'denied', approval: { asked: false, decision: 'blocked' }, reversible: false, policyRule: 'no-shell' },
    { seq: 4, tool: 'web_fetch', risk: 'moderate', outcome: 'error', approval: { asked: true, decision: 'rejected' }, reversible: false, policyRule: 'net-match' },
  ],
  cost: { inputTokens: 1200, outputTokens: 340, money: 0.0021 },
};

describe('receipt-format: summary line', () => {
  it('formats money with four decimals and tolerates junk', () => {
    expect(formatReceiptMoney(0.0021)).toBe('$0.0021');
    expect(formatReceiptMoney('abc')).toBe('$0.0000');
    expect(formatReceiptMoney(undefined)).toBe('$0.0000');
  });

  it('shortens hashes to 12 characters', () => {
    expect(shortHash('0123456789abcdef0123')).toBe('0123456789ab');
    expect(shortHash(undefined)).toBe('');
  });

  it('builds the collapsed summary with singular/plural and status', () => {
    const one = receiptSummaryText({ id: 'r_1', actions: 1, approvals: 1, cost: 0.5, hash: 'ffffffffffffffff', status: 'issued' }, t);
    expect(one).toBe('Receipt r_1 · 1 action · 1 approval · $0.5000 · #ffffffffffff');
    const many = receiptSummaryText({ id: 'r_2', actions: 3, approvals: 0, cost: 0, status: 'undone' }, t);
    expect(many).toBe('Receipt r_2 · 3 actions · 0 approvals · $0.0000 · undone');
    expect(receiptSummaryText(null, t)).toBe('');
  });

  it('names statuses and outcomes in plain words', () => {
    expect(statusLabel('issued', t)).toBe('issued');
    expect(statusLabel('undone', t)).toBe('undone');
    expect(statusLabel('partial', t)).toBe('partly undone');
    expect(outcomeLabel('ok', t)).toBe('ok');
    expect(outcomeLabel('error', t)).toBe('error');
    expect(outcomeLabel('denied', t)).toBe('denied');
    expect(outcomeLabel('weird', t)).toBe('weird');
  });

  it('uses the translation function when given', () => {
    const de = (k: string, fb: string) => ({ 'receipt.title': 'Beleg', 'receipt.actions': 'Aktionen', 'receipt.approvals': 'Freigaben' } as Record<string, string>)[k] ?? fb;
    expect(receiptSummaryText({ id: 'r_3', actions: 2, approvals: 2, cost: 0 }, de)).toBe('Beleg r_3 · 2 Aktionen · 2 Freigaben · $0.0000');
  });
});

describe('receipt-format: expanded card', () => {
  it('builds one plain row per action', () => {
    const rows = receiptRows(receipt, t);
    expect(rows).toHaveLength(4);
    expect(rows[0]).toEqual({ seq: 1, tool: 'read_file', risk: 'safe / green', outcome: 'ok', approval: 'no prompt', policy: '', level: '1', reversible: 'no' });
    expect(rows[1].approval).toBe('approved by alice');
    expect(rows[1].reversible).toBe('yes');
    expect(rows[2].approval).toBe('blocked');
    expect(rows[2].level).toBe('');
    expect(rows[3].approval).toBe('rejected by user');
    expect(receiptRows(null, t)).toEqual([]);
  });

  it('approvalLabel handles missing approval data', () => {
    expect(approvalLabel({}, t)).toBe('no prompt');
    expect(approvalLabel(undefined, t)).toBe('no prompt');
  });

  it('lists policy decisions with deny/approve/match effects and words', () => {
    const d = policyDecisions(receipt);
    expect(d).toEqual([
      { seq: 2, tool: 'write_file', rule: 'review-writes', effect: 'approve' },
      { seq: 3, tool: 'shell', rule: 'no-shell', effect: 'deny' },
      { seq: 4, tool: 'web_fetch', rule: 'net-match', effect: 'approve' },
    ]);
    expect(policyDecisionText(d[1], t)).toBe('#3 shell: rule no-shell blocked the call');
    expect(policyDecisionText(d[0], t)).toBe('#2 write_file: rule review-writes required an approval');
    expect(policyDecisionText({ seq: 9, tool: 'x', rule: 'r', effect: 'match' }, t)).toBe('#9 x: rule r matched');
    expect(policyDecisionText(null, t)).toBe('');
    expect(policyDecisions({ actions: [{ seq: 1, tool: 'a' }] })).toEqual([]);
  });

  it('formats the cost line', () => {
    expect(receiptCostText(receipt, t)).toBe('1200 + 340 tokens · $0.0021');
    expect(receiptCostText({}, t)).toBe('0 + 0 tokens · $0.0000');
  });

  it('decides whether Undo is offered', () => {
    expect(canUndo(null)).toBe(false);
    expect(canUndo({ undoable: false, reversible: 3 })).toBe(false);
    expect(canUndo({ undoable: true, reversible: 0 })).toBe(true);
    expect(canUndo({ reversible: 1 })).toBe(true);
    expect(canUndo({ reversible: 0 })).toBe(false);
    expect(canUndo(receipt)).toBe(true);
    expect(canUndo({ actions: [{ reversible: true, outcome: 'error' }] })).toBe(false);
  });
});

describe('receipt-format: verify and undo results', () => {
  it('explains a passing verification', () => {
    expect(verifyText({ ok: true }, t)).toBe('Verified: hash, signature and audit chain are intact.');
    expect(verifyText(undefined, t)).toBe('');
  });

  it('lists every failed check in plain words', () => {
    const text = verifyText({ ok: false, hashOk: false, hmacOk: false, auditEnabled: true, auditEntry: null, anchorOk: false, chain: { ok: false, brokenAt: 7 } }, t);
    expect(text.startsWith('NOT verified: ')).toBe(true);
    expect(text).toContain('the content does not match its hash');
    expect(text).toContain('the signature does not match');
    expect(text).toContain('the audit log entry is missing');
    expect(text).toContain('the audit anchor has changed');
    expect(text).toContain('the audit chain is broken at entry 7');
    expect(verifyText({ ok: false, hashOk: true }, t)).toBe('NOT verified: unknown reason');
  });

  it('describes an undo with restores, conflicts and non-reversible tools', () => {
    const o = { restored: ['/w/a.txt', '/w/b.txt'], conflicts: ['/w/c.txt'], alreadyRestored: 1, notReversible: ['shell'], force: false };
    expect(undoResultLines(o, t)).toEqual([
      'Files restored: 2',
      'Already restored earlier: 1',
      'Skipped because they changed after the run: /w/c.txt',
      'Cannot be undone: shell',
    ]);
    expect(undoHasConflicts(o)).toBe(true);
    expect(undoHasConflicts({ ...o, force: true })).toBe(false);
    expect(undoHasConflicts({ conflicts: [] })).toBe(false);
    expect(undoHasConflicts(null)).toBe(false);
  });

  it('says when there was nothing to undo', () => {
    expect(undoResultLines({ restored: [], conflicts: [], alreadyRestored: 0, notReversible: [] }, t)).toEqual(['Nothing to undo: this run made no workspace file changes.']);
    expect(undoResultLines({ restored: [], conflicts: [], notReversible: ['send_message'] }, t)).toEqual([
      'Nothing to undo: this run made no workspace file changes.',
      'Cannot be undone: send_message',
    ]);
    expect(undoResultLines(null, t)).toEqual([]);
  });
});

describe('receipt-format: autonomy panel', () => {
  it('describes progress towards the next level', () => {
    expect(autonomyProgressText({ pinned: 0, toNextPromotion: 3 }, t)).toBe('pinned');
    expect(autonomyProgressText({ toNextPromotion: null }, t)).toBe('at max');
    expect(autonomyProgressText({ toNextPromotion: 4 }, t)).toBe('4 to next');
    expect(autonomyProgressText(null, t)).toBe('');
  });

  it('describes the last incident', () => {
    expect(autonomyIncidentText({}, t)).toBe('none');
    const iso = '2026-12-18T10:00:00.000Z';
    expect(autonomyIncidentText({ lastIncidentAt: iso, lastIncidentReason: 'approval rejected' }, t)).toBe(`${localStamp(iso)} · approval rejected`);
  });

  it('shows incident times in local time, raw text when unparsable', () => {
    const d = new Date('2026-12-18T10:05:00.000Z');
    const p = (n: number) => String(n).padStart(2, '0');
    expect(localStamp(d.toISOString())).toBe(`${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`);
    expect(localStamp('not a date')).toBe('not a date');
  });

  it('keeps only tools with a track record or a pin', () => {
    const tools = [
      { tool: 'a', cleanCount: 0, failures: 0, incidents: 0 },
      { tool: 'b', cleanCount: 2, failures: 0, incidents: 0 },
      { tool: 'c', cleanCount: 0, failures: 0, incidents: 0, pinned: 0 },
      { tool: 'd', cleanCount: 0, failures: 1, incidents: 0 },
      { tool: 'e', cleanCount: 0, failures: 0, incidents: 0, updatedAt: '2026-12-18' },
    ];
    expect(trackedTools(tools).map((x) => x.tool)).toEqual(['b', 'c', 'd', 'e']);
    expect(trackedTools(undefined)).toEqual([]);
  });

  it('offers pin levels 0..maxLevel, clamped to 0..3', () => {
    expect(pinChoices(2)).toEqual([0, 1, 2]);
    expect(pinChoices(9)).toEqual([0, 1, 2, 3]);
    expect(pinChoices(-1)).toEqual([0]);
    expect(pinChoices('x')).toEqual([0]);
  });
});

describe('receipt-format: DOM wiring guards', () => {
  const chat = readJs('chat.js');
  const settings = readJs('panels-settings.js');
  const fmt = readJs('receipt-format.js');

  it('receipt-format.js stays DOM-free', () => {
    expect(fmt).not.toMatch(/\b(?:document|localStorage|window)\./);
    expect(fmt).not.toMatch(/^import /m);
  });

  it('chat.js renders the receipt card for live replies and loaded history', () => {
    expect(chat).toMatch(/from '\.\/receipt-format\.js'/);
    expect(chat).toMatch(/function receiptCard\(/);
    expect(chat).toMatch(/if \(d\.receipt\) attachReceipt\(/);
    expect(chat).toMatch(/r\.receipts/);
    expect(chat).toMatch(/\/receipt\/verify/);
    expect(chat).toMatch(/\/undo`/);
  });

  it('panels-settings.js has the Autonomy card with admin-only controls', () => {
    expect(settings).toMatch(/async function autonomyCard\(/);
    expect(settings).toMatch(/\/api\/autonomy\/mode/);
    expect(settings).toMatch(/\/api\/autonomy\/tools\//);
    expect(settings).toMatch(/await autonomyCard\(\)/);
    // Native replaceChildren() renders a null argument as the text "null": the card filters empty slots.
    expect(settings).toMatch(/body\.replaceChildren\(\.\.\.\[[\s\S]*?\]\.filter\(Boolean\)\)/);
  });

  it('chat.js refreshes the receipt status line after an undo', () => {
    expect(chat).toMatch(/if \(o\.status\) meta\.textContent = metaText\(o\.status\)/);
  });

  it('every receipt./autonomy. key used by the UI exists in EN and DE', () => {
    const used = new Set<string>();
    for (const src of [chat, settings, fmt]) {
      for (const m of src.matchAll(/['`]((?:receipt|autonomy)\.[A-Za-z]+)['`]/g)) used.add(m[1]);
    }
    expect(used.size).toBeGreaterThan(20);
    const en = locale('en');
    const de = locale('de');
    const missing: string[] = [];
    for (const key of used) {
      const [ns, k] = key.split('.');
      if (!en[ns]?.[k]) missing.push(`en:${key}`);
      if (!de[ns]?.[k]) missing.push(`de:${key}`);
    }
    expect(missing).toEqual([]);
  });
});
