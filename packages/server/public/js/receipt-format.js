/**
 * Pure, DOM-free formatting helpers for the Earned Autonomy UI (v5.16.0): the run-receipt card under
 * agent replies and the Settings → Autonomy panel. No imports from core.js, no document/localStorage,
 * so the logic is unit-testable under the plain Node test env. `t(key, fallback)` is passed in.
 */

const tr = (t, key, fallback) => (typeof t === 'function' ? t(key, fallback) : fallback);

/** "$0.0021" (4 decimals, like the chat meta line). */
export function formatReceiptMoney(n) {
  const v = Number(n);
  return `$${(Number.isFinite(v) ? v : 0).toFixed(4)}`;
}

/** First 12 hex chars of a receipt hash. */
export function shortHash(hash) {
  return String(hash || '').slice(0, 12);
}

/** One-line summary for the collapsed card: "Receipt r_ab12 · 3 actions · 1 approval · $0.0021 · 9f2c…". */
export function receiptSummaryText(brief, t) {
  if (!brief) return '';
  const n = Number(brief.actions) || 0;
  const a = Number(brief.approvals) || 0;
  const parts = [
    `${tr(t, 'receipt.title', 'Receipt')} ${brief.id}`,
    `${n} ${n === 1 ? tr(t, 'receipt.action', 'action') : tr(t, 'receipt.actions', 'actions')}`,
    `${a} ${a === 1 ? tr(t, 'receipt.approval', 'approval') : tr(t, 'receipt.approvals', 'approvals')}`,
    formatReceiptMoney(brief.cost),
  ];
  if (brief.hash) parts.push(`#${shortHash(brief.hash)}`);
  if (brief.status && brief.status !== 'issued') parts.push(statusLabel(brief.status, t));
  return parts.join(' · ');
}

/** Receipt status in words ("undone", "partly undone"); "issued" is the normal state. */
export function statusLabel(status, t) {
  if (status === 'undone') return tr(t, 'receipt.statusUndone', 'undone');
  if (status === 'partial') return tr(t, 'receipt.statusPartial', 'partly undone');
  return tr(t, 'receipt.statusIssued', 'issued');
}

/** Action outcome in words (ok / error / denied). */
export function outcomeLabel(outcome, t) {
  if (outcome === 'ok') return tr(t, 'receipt.outOk', 'ok');
  if (outcome === 'error') return tr(t, 'receipt.outError', 'error');
  if (outcome === 'denied') return tr(t, 'receipt.outDenied', 'denied');
  return String(outcome || '');
}

/**
 * True when the receipt (brief or full) still has file changes that undo can revert. The server's
 * `undoable` flag wins (it turns false once everything was restored or the pre-images were pruned);
 * without it, at least one reversible action that ran successfully is required.
 */
export function canUndo(receipt) {
  if (!receipt) return false;
  if (typeof receipt.undoable === 'boolean') return receipt.undoable;
  if (typeof receipt.reversible === 'number') return receipt.reversible > 0;
  return (Array.isArray(receipt.actions) ? receipt.actions : []).some((a) => a.reversible && a.outcome === 'ok');
}

/** How the approval step went, in words ("approved by user", "no prompt", "blocked"). */
export function approvalLabel(action, t) {
  const ap = (action && action.approval) || {};
  if (ap.asked) {
    const word = ap.decision === 'approved' ? tr(t, 'receipt.decApproved', 'approved') : ap.decision === 'rejected' ? tr(t, 'receipt.decRejected', 'rejected') : String(ap.decision || '');
    return `${word} ${tr(t, 'receipt.by', 'by')} ${ap.approver || 'user'}`;
  }
  if (ap.decision === 'blocked') return tr(t, 'receipt.blocked', 'blocked');
  return tr(t, 'receipt.noPrompt', 'no prompt');
}

/** Table rows for the actions table (plain strings). */
export function receiptRows(receipt, t) {
  return ((receipt && receipt.actions) || []).map((a) => ({
    seq: a.seq,
    tool: a.tool,
    risk: a.state ? `${a.risk} / ${a.state}` : a.risk,
    outcome: outcomeLabel(a.outcome, t),
    approval: approvalLabel(a, t),
    policy: a.policyRule || '',
    level: a.level === undefined || a.level === null ? '' : String(a.level),
    reversible: a.reversible ? tr(t, 'receipt.yes', 'yes') : tr(t, 'receipt.no', 'no'),
  }));
}

/** Policy-rule hits of a receipt: [{ seq, tool, rule, effect }] where effect is deny/approve/match. */
export function policyDecisions(receipt) {
  return ((receipt && receipt.actions) || [])
    .filter((a) => a.policyRule)
    .map((a) => ({ seq: a.seq, tool: a.tool, rule: a.policyRule, effect: a.outcome === 'denied' ? 'deny' : a.approval && a.approval.asked ? 'approve' : 'match' }));
}

/** One policy decision in words: "#2 shell: rule no-rm blocked the call". */
export function policyDecisionText(d, t) {
  if (!d) return '';
  const effect = d.effect === 'deny'
    ? tr(t, 'receipt.effDeny', 'blocked the call')
    : d.effect === 'approve'
      ? tr(t, 'receipt.effApprove', 'required an approval')
      : tr(t, 'receipt.effMatch', 'matched');
  return `#${d.seq} ${d.tool}: ${tr(t, 'receipt.rule', 'rule')} ${d.rule} ${effect}`;
}

/** Cost line: "1200 input + 340 output tokens · $0.0021". */
export function receiptCostText(receipt, t) {
  const c = (receipt && receipt.cost) || {};
  return `${c.inputTokens || 0} + ${c.outputTokens || 0} ${tr(t, 'receipt.tokens', 'tokens')} · ${formatReceiptMoney(c.money)}`;
}

/** Plain-language result of GET /api/runs/:id/receipt/verify. */
export function verifyText(v, t) {
  if (!v) return '';
  if (v.ok) return tr(t, 'receipt.verified', 'Verified: hash, signature and audit chain are intact.');
  const bad = [];
  if (!v.hashOk) bad.push(tr(t, 'receipt.badHash', 'the content does not match its hash'));
  if (v.hmacOk === false) bad.push(tr(t, 'receipt.badSignature', 'the signature does not match'));
  if (v.auditEnabled && !v.auditEntry) bad.push(tr(t, 'receipt.badAuditEntry', 'the audit log entry is missing'));
  if (v.anchorOk === false) bad.push(tr(t, 'receipt.badAnchor', 'the audit anchor has changed'));
  if (v.chain && !v.chain.ok) bad.push(tr(t, 'receipt.badChain', 'the audit chain is broken at entry {n}').replace('{n}', String(v.chain.brokenAt)));
  return `${tr(t, 'receipt.notVerified', 'NOT verified')}: ${bad.join('; ') || tr(t, 'receipt.unknownReason', 'unknown reason')}`;
}

/**
 * Plain-language result of POST /api/runs/:id/undo, as separate lines:
 * restored count, already restored, conflicts (files changed after the run), actions that cannot be undone.
 */
export function undoResultLines(o, t) {
  if (!o) return [];
  const restored = (o.restored || []).length;
  const conflicts = o.conflicts || [];
  const notRev = o.notReversible || [];
  if (!restored && !o.alreadyRestored && !conflicts.length) {
    const lines = [tr(t, 'receipt.undoNothing', 'Nothing to undo: this run made no workspace file changes.')];
    if (notRev.length) lines.push(tr(t, 'receipt.notReversible', 'Cannot be undone: {tools}').replace('{tools}', notRev.join(', ')));
    return lines;
  }
  const lines = [tr(t, 'receipt.restored', 'Files restored: {n}').replace('{n}', String(restored))];
  if (o.alreadyRestored) lines.push(tr(t, 'receipt.alreadyRestored', 'Already restored earlier: {n}').replace('{n}', String(o.alreadyRestored)));
  if (conflicts.length) lines.push(tr(t, 'receipt.conflicts', 'Skipped because they changed after the run: {files}').replace('{files}', conflicts.join(', ')));
  if (notRev.length) lines.push(tr(t, 'receipt.notReversible', 'Cannot be undone: {tools}').replace('{tools}', notRev.join(', ')));
  return lines;
}

/** True when an undo result has conflicts that a forced undo could overwrite. */
export function undoHasConflicts(o) {
  return !!(o && !o.force && Array.isArray(o.conflicts) && o.conflicts.length);
}

/** Progress text for one tool in the Autonomy panel ("pinned", "at max", "4 to next"). */
export function autonomyProgressText(tool, t) {
  if (!tool) return '';
  if (tool.pinned !== undefined && tool.pinned !== null) return tr(t, 'autonomy.pinned', 'pinned');
  if (tool.toNextPromotion === null || tool.toNextPromotion === undefined) return tr(t, 'autonomy.atMax', 'at max');
  return tr(t, 'autonomy.toNext', '{n} to next').replace('{n}', String(tool.toNextPromotion));
}

/** Last-incident text ("2026-12-18 10:00 · approval rejected" or "none"). */
export function autonomyIncidentText(tool, t) {
  if (!tool || !tool.lastIncidentAt) return tr(t, 'autonomy.none', 'none');
  return `${localStamp(tool.lastIncidentAt)} · ${tool.lastIncidentReason || ''}`.trim();
}

/** "YYYY-MM-DD HH:MM" in the viewer's local time (the stored value is UTC ISO); raw text if unparsable. */
export function localStamp(iso) {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return String(iso).replace('T', ' ').slice(0, 16);
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`;
}

/** Tools worth listing by default: those with a track record or a pin (the rest are at the default level). */
export function trackedTools(tools) {
  return (Array.isArray(tools) ? tools : []).filter((x) => x && (x.pinned !== undefined && x.pinned !== null || x.cleanCount > 0 || x.failures > 0 || x.incidents > 0 || x.updatedAt));
}

/** Levels an admin may pin: 0..maxLevel. */
export function pinChoices(maxLevel) {
  const m = Math.max(0, Math.min(3, Math.trunc(Number(maxLevel) || 0)));
  return Array.from({ length: m + 1 }, (_, i) => i);
}
