/** Chat panel: streaming replies, conversation switcher, per-message actions, copy-code, activity
 *  trace, run-settings popover, attachments, mic, audio playback, feedback. Dependency-free. */
import { api, esc, h, markdown, safe, state, stream, t, toast, when , apiCached} from './core.js';
import { confirmDialog, promptDialog } from './modal.js';
// Versioned: static imports don't inherit app.js's ?v (see panels-settings.js), and this file needs the new exports.
import { createRecognitionListener, createServerVoice, createSpeaker, createVoicePrefs, isLocalVoice, listenErrorKey, recognitionNeedsServer, replyPlaybackEligible, serverCan, speechRequest, supportsSpeechRecognition, toWav } from './voice.js?v=5.21.0';
import { settings } from './settings.js';
import { buildCompanionAside, isCompanionCollapsed, setCompanionCollapsed } from './companion.js';
import {
  EXAMPLE_PROMPT_KEYS,
  activityLabel,
  buildActivityTrace,
  buildTranscript,
  formatBytes,
  isTerminalPhase,
  lastUserText,
  normalizeSessions,
  renderCommandOutput,
  statusLineText,
  statusPhaseKey,
  trafficLightLabelKey,
  trafficLightState,
  wrapCodeBlocks,
} from './chat-helpers.js';
import {
  canUndo,
  policyDecisionText,
  policyDecisions,
  receiptCostText,
  receiptRows,
  receiptSummaryText,
  shortHash,
  statusLabel,
  undoHasConflicts,
  undoResultLines,
  verifyText,
} from './receipt-format.js';

const chat = { sessionId: localStorage.getItem('mercury.session') || undefined, attachments: [], running: null, attach: null, recorder: null, listener: null, lastUser: '', voiceComposed: false, speakingBtn: null, turnSeq: 0 };

// Hands-free voice state, persisted via the shared settings store so the Settings panel and the
// chat voice toggles read/write the SAME localStorage keys (no duplicated state).
const voicePrefs = settings;

// Which voice speaks and how speech is understood: chosen in Settings → Voice.
const voiceChoice = createVoicePrefs();
const serverVoice = createServerVoice({
  prefs: voiceChoice,
  fetchSpeech: async (text) => (await api('/api/voice/speak', { body: speechRequest(text, voiceChoice, await voiceServer()), raw: true })).blob(),
});
/** What the server can do for voice, or null; cached, so asking on every click is fine. */
const voiceServer = () => apiCached('/api/voice/options').catch(() => null);

let voiceNoticeShown = false;
const speaker = createSpeaker({
  serverSpeak: (text) => serverVoice.speak(text),
  serverReady: async (engine) => serverCan('tts', engine, await voiceServer()),
  localeOf: () => state.locale,
  prefs: voiceChoice,
  onServerError: (err) => {
    if (voiceNoticeShown) return;
    voiceNoticeShown = true;
    toast(`${t('voice.serverFailed')} ${err?.message ?? ''}`.trim(), true);
  },
});

function setSession(id) {
  chat.sessionId = id || undefined;
  if (id) localStorage.setItem('mercury.session', id);
  else localStorage.removeItem('mercury.session');
}
export const openSession = (id) => setSession(id);

/** Render reply/user markdown and inject copy-code buttons into fenced blocks (safe HTML only). */
const renderBody = (text) => wrapCodeBlocks(markdown(text), t('chat.copyCode'));

// Object URLs keyed by attachment path, so the frequent re-renders during streaming (innerHTML is
// rebuilt on every delta) reuse one blob per attachment instead of leaking a new object URL each time.
const attachmentBlobs = new Map();

/** True for a same-origin `/api/attachments/<id>` URL (resolved against the current origin). */
function isSameOriginAttachmentUrl(raw) {
  try {
    const u = new URL(raw, location.href);
    return u.origin === location.origin && /^\/api\/attachments\/[A-Za-z0-9_.-]+$/.test(u.pathname);
  } catch { return false; }
}

/**
 * Load same-origin attachment media inside freshly rendered HTML. A browser <img>/<audio>/<source>
 * cannot send the `Authorization: Bearer` header the /api/attachments endpoint requires, so those
 * requests 401 and nothing renders. Here we re-fetch each same-origin attachment with the bearer
 * token (like core.js's api()), turn the response into an object URL and swap it into the element.
 * Strictly limited to same-origin /api/attachments URLs — whitelisted direct https image hosts and
 * every other src are left untouched (loaded directly by the browser).
 */
async function hydrateAttachments(root) {
  if (!root?.querySelectorAll) return;
  const els = root.querySelectorAll('img[src], audio[src], source[src]');
  for (const el of els) {
    const raw = el.getAttribute('src');
    if (!raw || raw.startsWith('blob:') || raw.startsWith('data:') || !isSameOriginAttachmentUrl(raw)) continue;
    const u = new URL(raw, location.href);
    const key = u.pathname + u.search;
    try {
      let obj = attachmentBlobs.get(key);
      if (!obj) {
        const res = await fetch(key, { headers: state.token ? { authorization: `Bearer ${state.token}` } : {} });
        if (!res.ok) continue; // leave the (broken) element rather than reloading the page on 401
        obj = URL.createObjectURL(await res.blob());
        attachmentBlobs.set(key, obj);
      }
      if (el.getAttribute('src') !== obj) el.src = obj;
    } catch { /* network error → leave element as-is (degraded, not fatal) */ }
  }
}

/** Render a control-command output (help/tools/queue/…): monospace card or formatted help markdown. */
const renderCommand = (text) => renderCommandOutput(text, t('chat.copyCode'));

/** Copy text to the clipboard with a legacy execCommand fallback (no dependencies). */
async function copyText(text) {
  try {
    if (navigator.clipboard?.writeText) { await navigator.clipboard.writeText(String(text ?? '')); return true; }
  } catch { /* fall through to legacy path */ }
  const ta = document.createElement('textarea');
  ta.value = String(text ?? '');
  ta.style.position = 'fixed';
  ta.style.opacity = '0';
  document.body.append(ta);
  ta.select();
  try { document.execCommand('copy'); } catch { /* ignore */ }
  ta.remove();
  return true;
}

/**
 * Build a copy button (⧉) that copies getText() to the clipboard on click, with visual feedback:
 * the icon briefly flips to ✓ and a toast confirms. On failure it shows an error toast and leaves
 * the icon unchanged. Accessible: title + aria-label + keyboard-focusable (native <button>).
 */
function copyButton(getText, label = t('chat.copy'), cls = 'ghost msg-action') {
  const ico = h('span.msg-action-ico', {}, '⧉');
  const txt = h('span.msg-action-label', {}, label);
  const btn = h('button', { class: cls, type: 'button', title: label, 'aria-label': label }, ico, txt);
  btn.onclick = safe(async () => {
    let ok = false;
    try { ok = await copyText(getText()); } catch { ok = false; }
    if (ok) {
      btn.classList.add('copied');
      ico.textContent = '✓';
      txt.textContent = t('chat.copied');
      toast(t('chat.copied'));
      setTimeout(() => { ico.textContent = '⧉'; txt.textContent = label; btn.classList.remove('copied'); }, 1200);
    } else {
      toast(t('common.error'), true);
    }
  });
  return btn;
}

/** Collect the rendered conversation as {role, text} pairs (clean innerText per message body). */
function collectMessages(ui) {
  return [...ui.messages.querySelectorAll('.msg')].map((el) => {
    const role = el.classList.contains('user') ? 'user' : el.classList.contains('assistant') ? 'assistant' : 'system';
    const body = el.querySelector('.body');
    return { role, text: (body?.innerText || '').trim() };
  });
}

function bubble(role, text) {
  const body = h('div.body', { html: renderBody(text) });
  const extra = h('div.extra');
  const activity = h('div.activity-wrap');
  const meta = h('div.meta');
  const actions = h('div.msg-actions');
  const el = h(`div.msg.${role}`, {}, extra, activity, body, meta, actions);
  return { el, body, meta, extra, activity, actions, events: [], raw: text };
}

/** Stop the per-answer read-aloud (if any) and reset the speaking button's icon/state. */
function stopReplyPlayback() {
  speaker.cancel();
  if (chat.speakingBtn) {
    chat.speakingBtn.textContent = '🔊';
    chat.speakingBtn.classList.remove('speaking');
    chat.speakingBtn = null;
  }
}

/**
 * Per-answer loudspeaker button, placed under the answer text (in the message meta row).
 * GATED: visible/active ONLY when the global top-right voice setting is ON *and* the answer
 * came from a VOICE (microphone) request — see replyPlaybackEligible(). When ineligible the
 * button is HIDDEN (chosen over "disabled" to match the existing UI, which hides irrelevant
 * voice affordances rather than greying them out). Clicking toggles play ↔ stop.
 */
function playButton(text, fromVoice = false) {
  const btn = h('button.ghost.voice-reply-btn', { title: t('chat.playReply') }, '🔊');
  btn.dataset.fromVoice = fromVoice ? '1' : '0';
  btn.hidden = !replyPlaybackEligible(voicePrefs.autospeak, fromVoice);
  btn.onclick = safe(() => {
    serverVoice.unlock();
    if (chat.speakingBtn === btn) { stopReplyPlayback(); return; }
    stopReplyPlayback();
    chat.speakingBtn = btn;
    btn.textContent = '⏹';
    btn.classList.add('speaking');
    speaker.speak(text, { onEnd: () => { if (chat.speakingBtn === btn) stopReplyPlayback(); } });
  });
  return btn;
}

/** Re-evaluate every rendered per-answer loudspeaker's visibility when the global voice toggle flips. */
function refreshReplyPlaybackButtons() {
  document.querySelectorAll('.voice-reply-btn').forEach((btn) => {
    btn.hidden = !replyPlaybackEligible(voicePrefs.autospeak, btn.dataset.fromVoice === '1');
  });
  if (!voicePrefs.autospeak) stopReplyPlayback();
}

function feedbackButtons(runId) {
  const send = (positive) => safe(async () => (await api(`/api/runs/${runId}/feedback`, { body: { positive } }), toast(t('common.saved'))));
  return [h('button.ghost', { title: t('chat.good'), onclick: send(true) }, '👍'), h('button.ghost', { title: t('chat.bad'), onclick: send(false) }, '👎')];
}

/** Small table helper for the receipt card: header labels + rows of plain strings. */
function receiptTable(headers, rows) {
  return h('div.table-wrap', {},
    h('table.receipt-table', {},
      h('thead', {}, h('tr', {}, headers.map((x) => h('th', {}, x)))),
      h('tbody', {}, rows.map((r) => h('tr', {}, r.map((c) => h('td', {}, c)))))));
}

/**
 * Run receipt card (v5.16.0) under an assistant reply. Collapsed: one summary line. On the first
 * expand the full receipt is loaded (GET /api/runs/:id/receipt) and shows the actions, policy
 * decisions, cost and the Verify / Undo buttons. Undo is offered only while the run still has
 * reversible workspace file changes; overwriting files changed after the run is offered only after
 * an undo reported such conflicts.
 */
function receiptCard(brief) {
  const ref = encodeURIComponent(brief.runId || brief.id);
  const summary = h('summary', { title: t('receipt.summaryHint') }, receiptSummaryText(brief, t));
  const body = h('div.receipt-body', {}, h('span.muted.small', {}, t('receipt.loading')));
  const card = h('details.receipt-card', {}, summary, body);
  card.dataset.receiptId = brief.id;
  let loaded = false;

  const render = (rc) => {
    const rows = receiptRows(rc, t).map((r) => [`${r.seq}. ${r.tool}`, r.risk, r.level, r.outcome, r.approval, r.reversible]);
    const decisions = policyDecisions(rc);
    const result = h('div.receipt-result.small', { role: 'status', 'aria-live': 'polite' });
    const metaText = (status) => `${t('receipt.hash')}: ${shortHash(rc.hash)}${rc.hmac ? ` (${t('receipt.signed')})` : ''} · ${t('receipt.status')}: ${statusLabel(status, t)}`;
    const meta = h('div.muted', {}, metaText(rc.status));
    const verifyBtn = h('button.small', { type: 'button' }, t('receipt.verify'));
    verifyBtn.onclick = safe(async () => {
      verifyBtn.disabled = true;
      result.className = 'receipt-result small muted';
      result.textContent = t('receipt.verifying');
      try {
        const v = await api(`/api/runs/${ref}/receipt/verify`);
        result.className = `receipt-result small ${v.ok ? 'ok' : 'error'}`;
        result.textContent = verifyText(v, t);
      } catch (err) {
        result.className = 'receipt-result small error';
        result.textContent = `${t('receipt.verifyFailed')} ${err.message || ''}`.trim();
      } finally {
        verifyBtn.disabled = false;
      }
    });
    const buttons = h('div.receipt-buttons', {}, verifyBtn);
    let undoBtn = null;
    let forceBtn = null;
    const runUndo = async (force) => {
      result.className = 'receipt-result small muted';
      result.textContent = t('receipt.undoing');
      buttons.querySelectorAll('button').forEach((b) => (b.disabled = true));
      try {
        const o = await api(`/api/runs/${ref}/undo`, { body: { force } });
        const conflict = undoHasConflicts(o);
        result.className = `receipt-result small ${conflict ? 'warn' : 'ok'}`;
        result.replaceChildren(...undoResultLines(o, t).map((line) => h('div', {}, line)));
        summary.textContent = receiptSummaryText({ ...brief, status: o.status }, t);
        if (o.status) meta.textContent = metaText(o.status);
        undoBtn?.remove();
        forceBtn?.remove();
        if (conflict) {
          forceBtn = h('button.danger.small', { type: 'button' }, t('receipt.forceUndo'));
          forceBtn.onclick = safe(async () => {
            if (!(await confirmDialog(t('receipt.undoForce'), { title: t('receipt.undo'), okLabel: t('receipt.forceUndo'), danger: true }))) return;
            await runUndo(true);
          });
          buttons.append(forceBtn);
        }
      } catch (err) {
        result.className = 'receipt-result small error';
        result.textContent = `${t('receipt.undoFailed')} ${err.message || ''}`.trim();
      } finally {
        buttons.querySelectorAll('button').forEach((b) => (b.disabled = false));
      }
    };
    if (canUndo(rc)) {
      undoBtn = h('button.small', { type: 'button' }, t('receipt.undo'));
      undoBtn.onclick = safe(async () => {
        if (!(await confirmDialog(t('receipt.undoConfirm'), { title: t('receipt.undo'), okLabel: t('receipt.undo') }))) return;
        await runUndo(false);
      });
      buttons.append(undoBtn);
    }
    body.replaceChildren(
      receiptTable([t('receipt.colTool'), t('receipt.colRisk'), t('receipt.colLevel'), t('receipt.colOutcome'), t('receipt.colApproval'), t('receipt.colReversible')], rows),
      h('div.receipt-section', {},
        h('strong', {}, t('receipt.policy')),
        decisions.length
          ? h('ul.receipt-policy', {}, decisions.map((d) => h('li', {}, policyDecisionText(d, t))))
          : h('div.muted.small', {}, t('receipt.noPolicy'))),
      h('div.receipt-section.small', {},
        h('div', {}, `${t('receipt.cost')}: ${receiptCostText(rc, t)}`),
        meta,
        rc.budgetOverrun ? h('div.warn', {}, t('receipt.budgetOverrun')) : null),
      buttons,
      result,
    );
  };

  card.addEventListener('toggle', () => {
    if (!card.open || loaded) return;
    loaded = true;
    api(`/api/runs/${ref}/receipt`).then(render, (err) => {
      loaded = false; // allow a retry on the next expand
      body.replaceChildren(h('span.error.small', {}, `${t('receipt.loadFailed')} ${err.message || ''}`.trim()));
    });
  });
  return card;
}

/** Attach a receipt card to an assistant bubble (between the meta row and the hover actions). */
function attachReceipt(b, brief) {
  if (!brief || !brief.id || b.el.querySelector('.receipt-card')) return;
  b.el.insertBefore(receiptCard(brief), b.actions);
}

/** Per-reply hover actions: copy the reply, regenerate (resend last user turn), edit-and-resend. */
function fillAssistantActions(b, ui) {
  const copy = copyButton(() => b.raw);
  const regen = h('button.ghost.msg-action', { title: t('chat.regenerate'), onclick: () => regenerate(ui) }, '↻');
  const edit = h('button.ghost.msg-action', { title: t('chat.editResend'), onclick: () => editResend(ui) }, '✎');
  b.actions.replaceChildren(copy, regen, edit);
}

/** Per-message hover action for user messages: a single copy button (mirrors assistant copy). */
function fillUserActions(b) {
  b.actions.replaceChildren(copyButton(() => b.raw));
}

/** Resend the last user turn as a fresh message. */
function regenerate(ui) {
  if (chat.running) return;
  const text = chat.lastUser;
  if (!text) return toast(t('chat.nothingToRegen'), true);
  send(ui, text);
}

/** Drop the last user turn back into the composer for editing (does not auto-send). */
function editResend(ui) {
  if (!chat.lastUser) return toast(t('chat.nothingToRegen'), true);
  ui.input.value = chat.lastUser;
  autoGrow(ui.input);
  updateCharHint(ui);
  ui.input.focus();
}

/** The code/command text to show in a code-execution approval card, from the tool's arguments. */
function approvalCodeText(d) {
  const a = d.args || {};
  const code = a.code ?? a.script ?? a.command ?? a.cmd ?? a.source;
  if (typeof code === 'string' && code.trim()) return code;
  return typeof d.args === 'string' ? d.args : JSON.stringify(d.args ?? {}, null, 2);
}

function approvalCard(d) {
  const isCode = d.kind === 'code';
  const title = isCode ? t('chat.codeApprovalNeeded', 'Code execution needs your approval') : `${t('chat.approvalNeeded')}: ${d.title}`;
  const card = h('div.approval' + (isCode ? '.approval-code' : ''), { 'data-approval-id': d.id },
    h('strong', {}, title),
    d.tool ? h('div.small.muted', {}, h('code', {}, d.tool)) : null);
  // For a code-execution approval, show the actual code/command the agent wants to run.
  if (isCode) card.append(h('pre.approval-codeblock', {}, h('code', {}, approvalCodeText(d))));
  else card.append(h('div.small', {}, d.detail));
  const resolve = (approved) => safe(async () => {
    await api(`/api/approvals/${d.id}`, { body: { approved } });
    card.replaceChildren(h('span.small' + (approved ? '' : '.error'), {}, `${isCode ? t('chat.codeExecution', 'Code execution') : d.title}: ${approved ? '✔ ' + t('chat.approve') : '✖ ' + t('chat.deny')}`));
  });
  card.append(h('div.row', {}, h('button.primary', { onclick: resolve(true) }, t('chat.approve')), h('button', { onclick: resolve(false) }, t('chat.deny'))));
  return card;
}

/** Reflect an approval.resolved event (resolved elsewhere, by timeout, or on re-attach) in its card. */
function markApprovalResolved(b, d) {
  const card = b.extra.querySelector(`[data-approval-id="${d.id}"]`);
  if (card) card.replaceChildren(h('span.small' + (d.approved ? '' : '.error'), {}, `${t('chat.approvalNeeded')}: ${d.approved ? '✔' : '✖'}`));
}

/** Build the collapsible Activity strip from the accumulated bus events. */
function renderActivity(b, rootRun) {
  const trace = buildActivityTrace(b.events, rootRun);
  if (!trace.length) { b.activity.replaceChildren(); return; }
  const list = h('div.activity-list');
  for (const entry of trace) {
    const row = h('div.activity-item');
    const head = h('span.activity-head' + (entry.ok === false || entry.denied ? '.error' : ''), { title: entry.name }, activityLabel(entry));
    row.append(head);
    if (entry.args !== undefined && entry.args !== '') row.append(h('div.activity-detail', {}, h('span.small.muted', {}, `${t('chat.args')}: `), h('code.small', {}, typeof entry.args === 'string' ? entry.args : JSON.stringify(entry.args))));
    if (entry.result !== undefined && entry.result !== '') row.append(h('div.activity-detail', {}, h('span.small.muted', {}, `${t('chat.result')}: `), h('code.small', {}, (typeof entry.result === 'string' ? entry.result : JSON.stringify(entry.result)).slice(0, 600))));
    list.append(row);
  }
  // Expandable "all events" view with the fuller streamed list.
  const raw = h('details.activity-raw', {}, h('summary', {}, t('chat.allEvents')),
    h('div.events', {}, ...b.events.map((e) => h('div', {}, `${e.type} ${JSON.stringify(e.data || {}).slice(0, 240)}`))));
  const details = h('details.activity', {}, h('summary', {}, `${t('chat.activity')} (${trace.length})`), list, raw);
  b.activity.replaceChildren(details);
}

/**
 * Live agent-status strip: a traffic-light dot + pulsing status text + a locally-ticking elapsed
 * clock, fed by the derived `agent.status` events over the existing SSE stream. Dependency-free.
 * Traffic light (all three states pulse): RED = busy / actively processing, YELLOW = not done but
 * needs user data/input, GREEN = all outstanding activities complete, ready for a new instruction.
 */
function makeStatusStrip() {
  const dot = h('span.tl-dot', { 'aria-hidden': 'true' });
  const text = h('span.status-text');
  const el = h('div.agent-status', { role: 'status', 'aria-live': 'polite' }, dot, text);
  let timer = null;
  let base = 0;
  let since = 0;
  let last = null;
  const paint = () => {
    if (!last) return;
    const elapsed = base + (Date.now() - since);
    text.textContent = statusLineText({ ...last, elapsedMs: elapsed }, t(statusPhaseKey(last.phase)));
  };
  const setLight = (s) => {
    el.classList.remove('red', 'green', 'yellow');
    el.classList.add(s);
    const label = t(trafficLightLabelKey(s));
    dot.title = label;
    dot.setAttribute('aria-label', label);
    el.setAttribute('aria-label', label);
    // All three traffic-light states pulse (red = busy, yellow = needs input, green = ready).
    el.classList.add('pulsing');
  };
  const stopTick = () => { if (timer) { clearInterval(timer); timer = null; } };
  return {
    el,
    update(status) {
      last = status || {};
      base = Number(last.elapsedMs) || 0;
      since = Date.now();
      setLight(trafficLightState(last.phase));
      paint();
      stopTick();
      if (!isTerminalPhase(last.phase)) timer = setInterval(paint, 200);
    },
    ready() {
      stopTick();
      last = null;
      setLight('green');
      text.textContent = t('status.phase.ready');
    },
    stop() { stopTick(); },
  };
}

/** Render one streamed bus event: approvals/debug stay inline; tool/subagent/guardrail feed the trace. */
function showEvent(b, e, rootRun) {
  const d = e.data || {};
  if (e.type === 'approval.request') { b.extra.append(approvalCard(d)); return; }
  if (e.type === 'approval.resolved') { markApprovalResolved(b, d); return; }
  if (e.type === 'debug.paused') { b.extra.append(h('span.chip', {}, `⏸ ${d.kind} (Observability → resume)`)); return; }
  b.events.push(e);
  renderActivity(b, rootRun);
}

/**
 * A turn that was queued behind an in-flight turn on the same session streams no answer of its
 * own. Show a brief notice, then poll the session's queue a CAPPED number of times; once the
 * session is no longer busy and has nothing queued, reload history so the background answer
 * surfaces. Turn-token guarded: if the user switches/creates a session we stop and leave their
 * current view untouched. Never spins unbounded.
 */
async function surfaceQueued(ui, b, sessionId, myTurn) {
  b.raw = t('chat.queuedNotice');
  b.body.innerHTML = `<span class="muted">${esc(t('chat.queuedNotice'))}</span>`;
  ui.messages.scrollTop = ui.messages.scrollHeight;
  if (!sessionId) return;
  const MAX_ATTEMPTS = 40;       // hard cap
  const DELAY_MS = 1500;         // ~60s total ceiling
  for (let i = 0; i < MAX_ATTEMPTS; i += 1) {
    await new Promise((r) => setTimeout(r, DELAY_MS));
    if (chat.turnSeq !== myTurn) return;          // user moved on — don't disturb their view
    let status;
    try {
      status = await api(`/api/queue?sessionId=${encodeURIComponent(sessionId)}`);
    } catch {
      continue;                                    // transient error — keep trying within the cap
    }
    const stillQueued = Array.isArray(status?.queued) && status.queued.length > 0;
    if (!status?.busy && !stillQueued) {
      if (chat.turnSeq === myTurn) await loadHistory(ui); // background answer is done → surface it
      return;
    }
  }
}

async function send(ui, text, fromVoice = false) {
  if (!text.trim() || chat.running) return;
  // Monotonic turn token: lets stream callbacks below (run.start persist, done handler, queue
  // poller) detect that the user has since switched/created a session and skip re-pointing
  // chat.sessionId. We deliberately do NOT abort the old stream — the old session's answer must
  // still be written server-side; we only stop a stale stream from stealing the active pointer.
  const myTurn = (chat.turnSeq += 1);
  const setSessionIfCurrent = (id) => { if (id && chat.turnSeq === myTurn) setSession(id); };
  ui.clearEmpty();
  chat.lastUser = text;
  chat.voiceComposed = false;
  const opts = Object.fromEntries(['model', 'pattern', 'personality'].map((k) => [k, ui[k].value || undefined]));
  const userB = bubble('user', text);
  if (chat.attachments.length) userB.meta.append(...chat.attachments.map((a) => h('span.chip', {}, `📎 ${a.name}`)));
  fillUserActions(userB);
  ui.messages.append(userB.el);
  const b = bubble('assistant', `_${t('chat.thinking')}_`);
  ui.messages.append(b.el);
  ui.messages.scrollTop = ui.messages.scrollHeight;
  const controller = new AbortController();
  chat.running = { controller, runId: null };
  ui.setBusy(true);
  let out = '';
  let rootRun = null;
  const attachments = chat.attachments.map((a) => a.id);
  chat.attachments = [];
  ui.renderAttachments();
  try {
    await stream('/api/chat', { message: text, stream: true, sessionId: chat.sessionId, attachments, ...opts }, (type, d) => {
      if (type === 'delta') {
        out += d.text;
        b.raw = out;
        b.body.innerHTML = renderBody(out);
        hydrateAttachments(b.body);
      } else if (type === 'event') {
        if (d.type === 'run.start' && !rootRun) {
          chat.running.runId = rootRun = d.runId;
          // Persist the (possibly brand-new) session pointer as soon as the run begins, so a
          // mid-stream history refresh on a fresh chat can't lose the new conversation.
          setSessionIfCurrent(d.sessionId);
        }
        if (d.type === 'agent.status') ui.statusStrip.update(d.data || {});
        else showEvent(b, d, rootRun);
      } else if (type === 'done') {
        setSessionIfCurrent(d.sessionId);
        // Turn was queued behind an in-flight turn on this session: no answer streamed here.
        // Surface a notice and poll the queue so the background answer appears when it finishes.
        if (d.queued) { surfaceQueued(ui, b, d.sessionId || chat.sessionId, myTurn); return; }
        b.raw = d.output || out;
        // Control-command outputs (help/tools/queue/…) have NO run → d.runId is undefined; render them
        // in the alignment-preserving command card. /retry and /<skill> set d.runId → normal markdown.
        const isCmd = !!d.command && !d.runId;
        b.body.innerHTML = isCmd ? renderCommand(b.raw) : renderBody(b.raw);
        hydrateAttachments(b.body);
        if (d.usage) b.meta.append(h('span', {}, `${d.model ?? ''} · ${d.pattern ?? ''} · ${d.usage.inputTokens + d.usage.outputTokens} tok · $${(d.usage.cost ?? 0).toFixed(4)}`));
        b.meta.append(playButton(b.raw, fromVoice));
        if (d.runId) b.meta.append(...feedbackButtons(d.runId));
        if (d.receipt) attachReceipt(b, d.receipt);
        fillAssistantActions(b, ui);
        if (voicePrefs.autospeak) safe(() => speaker.speak(b.raw))();
      } else if (type === 'error') b.body.innerHTML = `<span class="error">${esc(t('common.error'))}: ${esc(d.error)}</span>`;
      ui.messages.scrollTop = ui.messages.scrollHeight;
    }, controller.signal);
  } catch (err) {
    if (err.name !== 'AbortError') b.body.innerHTML = `<span class="error">${esc(err.message)}</span>`;
  } finally {
    chat.running = null;
    ui.setBusy(false);
    ui.statusStrip.ready(); // prompt is open again → traffic light back to green/ready
  }
}

/** Abort the current live re-attach stream (if any) and clear any attach-driven busy state. */
function detachAttach(ui) {
  if (chat.attach) { chat.attach.abort(); chat.attach = null; }
  // Only reset busy if the busy state was owned by an attach (not an active local send()).
  if (ui && chat.running && chat.running.attach) { chat.running = null; ui.setBusy(false); }
}

/**
 * Re-attach to a session's in-flight background agent (§2bb). When a session is opened whose
 * generation is still running (the user had switched away), replay its buffered partial output and
 * continue live so the answer is never lost or shown as a dead/empty bubble. The server is lazy: a
 * 204 (nothing running) makes stream() throw on the empty body, which we swallow — the already
 * rendered history is then the correct view. Guarded by turnSeq + sessionId so a stale attach from a
 * previously opened session can never write into the current view. Detaching NEVER aborts the run.
 */
function attachToSession(ui, sessionId) {
  if (!sessionId) return;
  detachAttach(ui);
  const controller = new AbortController();
  chat.attach = controller;
  const myTurn = chat.turnSeq;
  const mine = () => chat.turnSeq === myTurn && chat.sessionId === sessionId && !controller.signal.aborted;
  // Reflect that the session is still processing: show Stop; the Stop button (chat.running.runId)
  // truly stops the run, while aborting this controller merely detaches.
  chat.running = { controller, runId: null, attach: true };
  ui.setBusy(true);
  let b = null;         // assistant bubble, created lazily on first streamed output
  let userShown = false;
  let out = '';
  let rootRun = null;
  const ensureBubble = () => {
    if (b) return b;
    ui.clearEmpty();
    b = bubble('assistant', `_${t('chat.thinking')}_`);
    ui.messages.append(b.el);
    ui.messages.scrollTop = ui.messages.scrollHeight;
    return b;
  };
  const settle = () => { if (chat.running && chat.running.controller === controller) { chat.running = null; ui.setBusy(false); } ui.statusStrip.ready(); };
  (async () => {
    try {
      await stream('/api/chat/attach', { sessionId }, (type, d) => {
        if (!mine()) return;
        if (type === 'delta') {
          // replace:true is the server's buffer replay (full text so far); plain deltas append.
          out = d.replace ? d.text : out + d.text;
          const bb = ensureBubble();
          bb.raw = out;
          bb.body.innerHTML = renderBody(out);
          hydrateAttachments(bb.body);
        } else if (type === 'event') {
          if (d.type === 'run.start') {
            if (!rootRun) { rootRun = d.runId; if (chat.running) chat.running.runId = rootRun; }
            // The in-flight turn's user message is not persisted until the turn finishes, so it is
            // absent from the restored history; derive the user bubble from the run input instead.
            if (!userShown) {
              userShown = true;
              const input = d.data && d.data.input;
              if (input) {
                const ub = bubble('user', input);
                fillUserActions(ub);
                if (b) ui.messages.insertBefore(ub.el, b.el); else ui.messages.append(ub.el);
                chat.lastUser = input;
              }
            }
          }
          const bb = ensureBubble();
          if (d.type === 'agent.status') ui.statusStrip.update(d.data || {});
          else showEvent(bb, d, rootRun);
        } else if (type === 'done') {
          const bb = ensureBubble();
          bb.raw = d.output || out;
          const isCmd = !!d.command && !d.runId;
          bb.body.innerHTML = isCmd ? renderCommand(bb.raw) : renderBody(bb.raw);
          hydrateAttachments(bb.body);
          if (d.usage) bb.meta.append(h('span', {}, `${d.model ?? ''} · ${d.pattern ?? ''} · ${d.usage.inputTokens + d.usage.outputTokens} tok · $${(d.usage.cost ?? 0).toFixed(4)}`));
          bb.meta.append(playButton(bb.raw));
          if (d.runId) bb.meta.append(...feedbackButtons(d.runId));
          if (d.receipt) attachReceipt(bb, d.receipt);
          fillAssistantActions(bb, ui);
          settle();
        } else if (type === 'error') {
          ensureBubble().body.innerHTML = `<span class="error">${esc(t('common.error'))}: ${esc(d.error)}</span>`;
          settle();
        }
        ui.messages.scrollTop = ui.messages.scrollHeight;
      }, controller.signal);
    } catch {
      // 204 (nothing running), an aborted detach, or a transient error — keep the rendered history.
    } finally {
      if (chat.attach === controller) chat.attach = null;
      settle();
    }
  })();
}

async function loadHistory(ui) {
  detachAttach(ui); // opening/reloading a session tears down any previous session's live re-attach
  if (!chat.sessionId) return ui.showEmpty();
  let r;
  try {
    r = await api(`/api/sessions/${chat.sessionId}`);
  } catch (err) {
    // Only a 404 means the session is genuinely gone → clear the pointer. Any other error
    // (network blip, 5xx, timeout) is transient: KEEP the session pointer and the current view,
    // and show a non-fatal toast. Never drop a still-existing conversation on a transient failure.
    if (err && err.status === 404) { setSession(undefined); return ui.showEmpty(); }
    toast(t('chat.historyLoadFailed'), 'error');
    return;
  }
  if (!r || !r.messages) { setSession(undefined); return ui.showEmpty(); }
  ui.messages.replaceChildren();
  // v5.16.0: run receipts keyed by run id. A run can leave several assistant messages; the card goes
  // under the LAST shown assistant message of that run (the final reply), like in the live chat.
  const receipts = r.receipts || {};
  const lastOfRun = new Map();
  r.messages.forEach((m, i) => {
    if (m.role === 'assistant' && m.run_id && receipts[m.run_id] && m.content && m.content.trim()) lastOfRun.set(m.run_id, i);
  });
  for (const [i, m] of r.messages.entries()) {
    // Skip empty assistant bubbles (intermediate tool-step turns carry no reply text) so a blank
    // bubble never appears in restored history — double-safety with the server-side filter.
    if (m.role === 'assistant' && !(m.content && m.content.trim())) continue;
    const b = bubble(m.role, m.content);
    hydrateAttachments(b.body); // media in restored history needs the authenticated blob swap too
    if (m.role === 'assistant') {
      b.meta.append(playButton(m.content));
      if (m.run_id && lastOfRun.get(m.run_id) === i) attachReceipt(b, receipts[m.run_id]);
      fillAssistantActions(b, ui);
    } else if (m.role === 'user') {
      fillUserActions(b);
    }
    ui.messages.append(b.el);
  }
  chat.lastUser = lastUserText(r.messages);
  if (!r.messages.length && !r.running) ui.showEmpty();
  ui.messages.scrollTop = ui.messages.scrollHeight;
  // The session still has a background turn generating (the user had switched away): re-attach to
  // the live agent to replay its partial output and continue streaming to completion.
  if (r.running) attachToSession(ui, chat.sessionId);
}

/** Submit a message through the same path the Send button uses (so auto-send is identical to a click). */
function submit(ui, text, fromVoice = false) {
  if (!text || !text.trim() || chat.running) return;
  ui.input.value = '';
  autoGrow(ui.input);
  updateCharHint(ui);
  send(ui, text, fromVoice);
}

/** Handle a finished transcription: drop into the input, and auto-send hands-free when enabled. */
function onTranscript(ui, text) {
  const clean = (text || '').trim();
  if (!clean) return;
  if (voicePrefs.autosend) {
    submit(ui, clean, true);
  } else {
    // Transcript dropped into the composer: mark this turn as voice-composed so the answer
    // stays eligible for read-aloud when the user later presses Send/Enter manually.
    ui.input.value = (ui.input.value ? ui.input.value + ' ' : '') + clean;
    chat.voiceComposed = true;
    autoGrow(ui.input);
    updateCharHint(ui);
    ui.input.focus();
  }
}

/** Show/clear the "listening…" state on the mic button. */
function setMicState(ui, listening) {
  ui.mic.textContent = listening ? '🔴' : '🎤';
  ui.mic.title = listening ? t('chat.listening') : t('chat.record');
  ui.mic.classList.toggle('listening', !!listening);
}

/** Browser speech recognition; shows what it understands while the user speaks. */
function startRecognition(ui, canRecord) {
  let record = false;
  let silent = true; // neither text nor an error so far
  const started = Date.now();
  chat.listener = createRecognitionListener({
    localeOf: () => state.locale,
    onState: (st) => {
      setMicState(ui, st === 'listening');
      ui.input.placeholder = st === 'listening' ? t('chat.listening') : t('chat.placeholder');
      // The recognition service is out of reach: from now on record here and let the server listen.
      if (st === 'idle' && record) { toast(t('voice.switched')); safe(() => startRecording(ui))(); }
      // Some browsers offer speech recognition that never answers: say so, and record the next time.
      else if (st === 'idle' && silent && Date.now() - started > 2000) {
        chat.recognitionBroken = true;
        toast(t(listenErrorKey('no-speech')), true);
      }
    },
    onInterim: (text) => { silent = false; ui.input.placeholder = text; },
    onFinal: (text) => { silent = false; onTranscript(ui, text); },
    onError: (code) => {
      silent = false;
      if (code === 'aborted') return;
      if (canRecord && recognitionNeedsServer(code)) { chat.recognitionBroken = true; record = true; return; }
      toast(t(listenErrorKey(code)), true);
    },
  });
  chat.listener.start();
}

/** Record until the next click and let the server write down what was said. */
async function startRecording(ui) {
  if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === 'undefined') return toast(t(listenErrorKey('insecure')), true);
  let media;
  try {
    media = await navigator.mediaDevices.getUserMedia({ audio: true });
  } catch (err) {
    return toast(t(listenErrorKey(err?.name)), true);
  }
  const rec = new MediaRecorder(media);
  const chunks = [];
  const limit = setTimeout(() => rec.state !== 'inactive' && rec.stop(), 5 * 60_000);
  rec.ondataavailable = (e) => { if (e.data?.size) chunks.push(e.data); };
  rec.onstop = safe(async () => {
    clearTimeout(limit);
    media.getTracks().forEach((tr) => tr.stop());
    chat.recorder = null;
    setMicState(ui, false);
    ui.input.placeholder = t('chat.transcribing');
    try {
      let blob = new Blob(chunks, { type: rec.mimeType || 'audio/webm' });
      if ((await voiceServer())?.stt?.wav) blob = await toWav(blob);
      const path = `/api/voice/transcribe${voiceChoice.listen === 'local' ? '?provider=local' : ''}`;
      const text = blob.size ? (await api(path, { body: blob })).text : '';
      if (text?.trim()) onTranscript(ui, text);
      else toast(t(listenErrorKey('empty')), true);
    } finally {
      ui.input.placeholder = t('chat.placeholder');
    }
  });
  rec.start();
  chat.recorder = rec;
  setMicState(ui, true);
  ui.input.placeholder = t('voice.recording');
}

/** Microphone button: start, or stop what is running. Settings → Voice can fix the way it listens. */
async function micClick(ui) {
  serverVoice.unlock();
  if (chat.listener?.active) return chat.listener.stop();
  if (chat.recorder) return chat.recorder.stop();
  if (chat.micStarting) return;
  chat.micStarting = true;
  try {
    stopReplyPlayback(); // otherwise the microphone hears the answer
    speaker.cancel();
    const wish = voiceChoice.listen;
    const server = await voiceServer();
    const canRecord = serverCan('stt', wish, server);
    // Mercury's own voice is there: free, private and the same in every browser, so nothing else is tried first.
    const own = canRecord && isLocalVoice(wish, server?.stt);
    const canRecognise = supportsSpeechRecognition();
    // Mercury's own voice was chosen so that nothing goes online: never use the browser's service instead.
    if (wish === 'local' && !canRecord) toast(t('voice.errLocalMissing'), true);
    else if (canRecognise && !own && wish !== 'server' && (wish === 'browser' || !canRecord || !chat.recognitionBroken)) startRecognition(ui, canRecord && wish !== 'browser');
    else if (canRecord) await startRecording(ui);
    else if (canRecognise) startRecognition(ui, false);
    else toast(t('voice.errNoService'), true);
  } finally {
    chat.micStarting = false;
  }
}

/** Auto-grow the composer textarea up to a cap. */
function autoGrow(el) {
  el.style.height = 'auto';
  el.style.height = `${Math.min(el.scrollHeight, 220)}px`;
}

/** Update the char hint next to the composer. */
function updateCharHint(ui) {
  const n = ui.input.value.length;
  ui.charHint.textContent = n ? `${n} ${t('chat.chars')}` : '';
}

/**
 * Position a fixed, body-portaled popover just below its anchor, right-aligned to
 * the anchor's right edge, then clamp it inside the viewport so it never overflows
 * off-screen on small windows.
 */
function positionPopover(pop, anchor) {
  const a = anchor.getBoundingClientRect();
  const margin = 8;
  // Measure after it is visible so width/height are real.
  const pw = pop.offsetWidth || 240;
  const ph = pop.offsetHeight || 0;
  const vw = document.documentElement.clientWidth;
  const vh = document.documentElement.clientHeight;
  let left = a.right - pw;            // right-align to the anchor
  let top = a.bottom + 6;             // just below the anchor
  left = Math.max(margin, Math.min(left, vw - pw - margin));
  if (top + ph > vh - margin) top = Math.max(margin, a.top - ph - 6); // flip above if it would overflow
  top = Math.max(margin, Math.min(top, vh - ph - margin));
  pop.style.left = `${Math.round(left)}px`;
  pop.style.top = `${Math.round(top)}px`;
}

/**
 * Toggle a popover open/closed. On open it is portaled to <body> (position:fixed)
 * so it escapes the chat panel's stacking/clipping context and paints above the
 * sidebar, anchored to the trigger button, and restored to its original parent on
 * close. Closes on outside-click and Escape.
 */
function togglePopover(pop, anchor) {
  const willOpen = pop.classList.contains('hidden');
  if (!willOpen) { closePopover(pop); return; }
  // Remember where it lived so we can restore it exactly on close.
  pop._home = { parent: pop.parentNode, next: pop.nextSibling };
  document.body.appendChild(pop);
  pop.classList.remove('hidden');
  positionPopover(pop, anchor);
  // Re-clamp on viewport changes while open.
  const onReflow = () => positionPopover(pop, anchor);
  const onDoc = (ev) => {
    if (pop.contains(ev.target) || anchor.contains(ev.target)) return;
    closePopover(pop);
  };
  const onKey = (ev) => { if (ev.key === 'Escape') { closePopover(pop); anchor.focus?.(); } };
  pop._cleanup = () => {
    document.removeEventListener('mousedown', onDoc);
    document.removeEventListener('keydown', onKey);
    window.removeEventListener('resize', onReflow);
    window.removeEventListener('scroll', onReflow, true);
  };
  setTimeout(() => {
    document.addEventListener('mousedown', onDoc);
    document.addEventListener('keydown', onKey);
    window.addEventListener('resize', onReflow);
    window.addEventListener('scroll', onReflow, true);
  }, 0);
}

/** Hide a popover, detach its listeners, and move it back to its original parent. */
function closePopover(pop) {
  if (pop.classList.contains('hidden')) return;
  pop.classList.add('hidden');
  pop._cleanup?.();
  pop._cleanup = null;
  pop.style.left = '';
  pop.style.top = '';
  if (pop._home) {
    pop._home.parent?.insertBefore(pop, pop._home.next);
    pop._home = null;
  }
}

export async function renderChat(view) {
  const models = await apiCached('/api/models').catch(() => ({ providers: [], patterns: [], personalities: [] }));
  const select = (items, label) => h('select', { title: label }, h('option', { value: '' }, `${label}: ${t('chat.default')}`), items.map((v) => h('option', { value: v.name ?? v }, v.title ?? v.name ?? v)));
  const modelOpts = [...new Set([models.defaultModel, ...(models.profiles || []).map((p) => p.id ?? p.name ?? p), ...models.providers.map((p) => `${p}/`)].filter((x) => typeof x === 'string' && !x.endsWith('/')))];
  const ui = {
    messages: h('div.messages'),
    input: h('textarea', { placeholder: t('chat.placeholder'), rows: 1 }),
    model: select(modelOpts, t('chat.model')),
    pattern: select(models.patterns || [], t('chat.pattern')),
    personality: select(models.personalities || [], t('chat.personality')),
    attachList: h('div.attachments'),
    file: h('input', { type: 'file', multiple: true, hidden: true }),
    mic: h('button', { title: t('chat.record') }, '🎤'),
    readAloud: h('button.ghost', {}, '🔇'),
    autoSend: h('button.ghost', {}, '🖐'),
    charHint: h('span.small.muted.char-hint'),
    modelPill: h('span.model-pill'),
    gear: h('button.ghost', { title: t('chat.runSettings') }, '⚙'),
    copyChatBtn: h('button.ghost.copy-chat-btn', { title: t('chat.copyChat'), 'aria-label': t('chat.copyChat') }, h('span.copy-chat-ico', {}, '⧉'), h('span.copy-chat-label', {}, t('chat.copyChatShort'))),
    switchBtn: h('button.ghost', { title: t('chat.conversations') }, '🗂'),
    duetBtn: h('button.ghost', { title: t('companion.toggle', 'Companion') }, '✦'),
    sendBtn: h('button.primary', {}, t('chat.send')),
    stopBtn: h('button.danger.hidden', {}, t('chat.stop')),
    statusStrip: makeStatusStrip(),
  };
  // Preselect the Chat defaults chosen in the unified Settings panel (shared keys; '' = Mercury default).
  for (const k of ['model', 'pattern', 'personality']) if (settings[k]) ui[k].value = settings[k];
  ui.setBusy = (busy) => {
    ui.sendBtn.classList.toggle('hidden', busy);
    ui.stopBtn.classList.toggle('hidden', !busy);
    ui.input.classList.toggle('busy', busy);
  };

  // ---- Empty state (fresh chat) --------------------------------------------
  ui.showEmpty = () => {
    if (ui.messages.querySelector('.msg')) return;
    const examples = EXAMPLE_PROMPT_KEYS.map((k) => h('button.example', {
      onclick: () => { ui.input.value = t(k); autoGrow(ui.input); updateCharHint(ui); ui.input.focus(); },
    }, t(k)));
    ui.messages.replaceChildren(h('div.empty-state', {},
      h('div.empty-title', {}, t('chat.emptyTitle')),
      h('div.empty-sub.muted', {}, t('chat.emptySub')),
      h('div.examples', {}, ...examples)));
  };
  ui.clearEmpty = () => { ui.messages.querySelector('.empty-state')?.remove(); };

  // ---- Run-settings popover + model pill -----------------------------------
  const updatePill = () => { ui.modelPill.textContent = settings.model || models.defaultModel || t('chat.default'); };
  for (const k of ['model', 'pattern', 'personality']) ui[k].onchange = () => { settings[k] = ui[k].value; updatePill(); };
  updatePill();
  const runPopover = h('div.popover.hidden', {},
    h('div.popover-row', {}, h('label', {}, t('chat.model')), ui.model),
    h('div.popover-row', {}, h('label', {}, t('chat.pattern')), ui.pattern),
    h('div.popover-row', {}, h('label', {}, t('chat.personality')), ui.personality));
  ui.gear.onclick = () => togglePopover(runPopover, ui.gear);

  // ---- Conversation switcher -----------------------------------------------
  const switchList = h('div.switcher-list');
  const loadSessionInto = async (id) => {
    chat.turnSeq += 1; // user-initiated switch → invalidate any in-flight stream's pointer writes
    setSession(id);
    ui.messages.replaceChildren();
    await loadHistory(ui);
    closePopover(switchPopover);
  };
  const refreshSwitcher = safe(async () => {
    const resp = await api('/api/sessions');
    const rows = normalizeSessions(resp);
    // Sessions with a live background agent still generating (§2bb) get a processing spinner badge.
    const running = new Set(resp && Array.isArray(resp.running) ? resp.running : []);
    if (!rows.length) { switchList.replaceChildren(h('p.muted.small', {}, t('sessions.title'))); return; }
    switchList.replaceChildren(...rows.slice(0, 30).map((s) => {
      const open = h('button.ghost.switch-open', { title: t('sessions.continue'), onclick: safe(() => loadSessionInto(s.id)) },
        h('span.switch-title', {}, s.title),
        running.has(s.id) ? h('span.session-spinner', { title: t('sessions.processing') }) : null,
        s.updated_at ? h('span.small.muted', {}, when(s.updated_at)) : null);
      if (s.id === chat.sessionId) open.classList.add('active');
      if (running.has(s.id)) open.classList.add('session-processing');
      const rename = h('button.ghost', { title: t('sessions.rename'), onclick: safe(async () => {
        const title = await promptDialog(t('sessions.rename'), { defaultValue: s.title || '' });
        if (title !== null) { await api(`/api/sessions/${s.id}`, { method: 'PATCH', body: { title } }); refreshSwitcher(); }
      }) }, '✎');
      const del = h('button.ghost.danger', { title: t('common.delete'), onclick: safe(async () => {
        if (!(await confirmDialog(t('common.confirmDelete'), { danger: true }))) return;
        await api(`/api/sessions/${s.id}`, { method: 'DELETE' });
        if (s.id === chat.sessionId) { setSession(undefined); ui.messages.replaceChildren(); ui.showEmpty(); }
        refreshSwitcher();
      }) }, '🗑');
      return h('div.switch-row', {}, open, rename, del);
    }));
  });
  const switchPopover = h('div.popover.switcher.hidden', {}, h('div.popover-head', {}, h('strong', {}, t('chat.conversations'))), switchList);
  ui.switchBtn.onclick = async () => {
    togglePopover(switchPopover, ui.switchBtn);
    if (switchPopover.classList.contains('hidden')) return;
    await refreshSwitcher();
    // Content loads async and changes the height; re-anchor so it stays in the viewport.
    if (!switchPopover.classList.contains('hidden')) positionPopover(switchPopover, ui.switchBtn);
  };

  // ---- Voice toggles -------------------------------------------------------
  ui.renderReadAloud = () => {
    const on = voicePrefs.autospeak;
    ui.readAloud.textContent = on ? '🔊' : '🔇';
    ui.readAloud.classList.toggle('active', on);
    ui.readAloud.title = `${t('chat.readAloud')}: ${on ? t('chat.readAloudOn') : t('chat.readAloudOff')}`;
  };
  ui.readAloud.onclick = () => {
    voicePrefs.autospeak = !voicePrefs.autospeak;
    if (voicePrefs.autospeak) serverVoice.unlock();
    if (!voicePrefs.autospeak) speaker.cancel();
    ui.renderReadAloud();
    // Flipping the global voice setting shows/hides every rendered per-answer loudspeaker.
    refreshReplyPlaybackButtons();
  };
  ui.renderReadAloud();
  ui.renderAutoSend = () => {
    const on = voicePrefs.autosend;
    ui.autoSend.textContent = on ? '🗣' : '🖐';
    ui.autoSend.classList.toggle('active', on);
    ui.autoSend.title = `${t('chat.autoSend')}: ${on ? t('chat.autoSendOn') : t('chat.autoSendOff')}`;
  };
  ui.autoSend.onclick = () => { voicePrefs.autosend = !voicePrefs.autosend; ui.renderAutoSend(); };
  ui.renderAutoSend();

  // ---- Attachments (with image thumbnails + sizes) -------------------------
  ui.renderAttachments = () => {
    ui.attachList.replaceChildren(...chat.attachments.map((a, i) => {
      const isImg = a.kind === 'image' || /^image\//.test(a.mime || '');
      const thumb = isImg ? h('img.attach-thumb', { src: `/api/attachments/${a.id}`, alt: a.name }) : h('span.attach-icon', {}, '📎');
      const meta = h('span.attach-meta', {}, h('span.attach-name', { title: a.name }, a.name), a.size ? h('span.small.muted', {}, formatBytes(a.size)) : null);
      const rm = h('button.ghost', { title: t('common.delete'), onclick: () => (chat.attachments.splice(i, 1), ui.renderAttachments()) }, '×');
      return h('span.attach-chip', {}, thumb, meta, rm);
    }));
    hydrateAttachments(ui.attachList); // swap thumbnail <img> srcs for authenticated blobs
  };
  ui.file.onchange = safe(async () => {
    for (const f of ui.file.files) chat.attachments.push(await api(`/api/attachments?name=${encodeURIComponent(f.name)}`, { body: f }));
    ui.file.value = '';
    ui.renderAttachments();
  });

  // ---- Composer wiring -----------------------------------------------------
  ui.mic.onclick = safe(() => micClick(ui));
  voiceServer(); // asked now, so that the first click on the microphone starts at once
  ui.input.oninput = () => { chat.voiceComposed = false; autoGrow(ui.input); updateCharHint(ui); };
  ui.sendBtn.onclick = () => {
    const text = ui.input.value;
    const fromVoice = chat.voiceComposed;
    ui.input.value = '';
    autoGrow(ui.input);
    updateCharHint(ui);
    send(ui, text, fromVoice);
  };
  ui.stopBtn.onclick = safe(async () => {
    const r = chat.running;
    if (r?.runId) await api(`/api/runs/${r.runId}/stop`, { body: {} });
    r?.controller.abort();
  });
  ui.input.onkeydown = (e) => {
    if (e.key === 'Enter' && !e.shiftKey) (e.preventDefault(), ui.sendBtn.click());
  };
  // Copy whole chat: gather every rendered message (role + clean text) and copy the transcript.
  ui.copyChatBtn.onclick = safe(async () => {
    const msgs = collectMessages(ui).filter((m) => m.text);
    if (!msgs.length) return toast(t('chat.nothingToCopy'), true);
    const transcript = buildTranscript(msgs, { user: t('chat.roleUser'), assistant: t('chat.roleAssistant') });
    const ok = await copyText(transcript);
    if (ok) {
      const ico = ui.copyChatBtn.querySelector('.copy-chat-ico') || ui.copyChatBtn;
      ui.copyChatBtn.classList.add('copied');
      ico.textContent = '✓';
      toast(t('chat.copiedChat'));
      setTimeout(() => { ico.textContent = '⧉'; ui.copyChatBtn.classList.remove('copied'); }, 1200);
    } else {
      toast(t('common.error'), true);
    }
  });

  // Delegated copy-code: any ⧉ button inside a rendered code block copies that block's text.
  ui.messages.addEventListener('click', (e) => {
    const btn = e.target.closest?.('.copy-code');
    if (!btn) return;
    const code = btn.parentElement?.querySelector('code');
    if (!code) return;
    copyText(code.textContent);
    const prev = btn.textContent;
    btn.textContent = '✓';
    setTimeout(() => { btn.textContent = prev; }, 1200);
  });

  const newBtn = h('button', { onclick: () => { chat.turnSeq += 1; setSession(undefined); chat.lastUser = ''; ui.messages.replaceChildren(); ui.showEmpty(); } }, t('chat.newSession'));
  // ---- Companion side panel (daemon output alongside the conversation) -------------------------
  const companion = buildCompanionAside({
    onSendToChat: (text) => {
      if (!text) return;
      ui.input.value = ui.input.value ? `${ui.input.value}\n${text}` : text;
      autoGrow(ui.input);
      updateCharHint(ui);
      ui.input.focus();
    },
  });
  const layout = h('div.chat-layout', {});
  const applyCompanion = (collapsed) => {
    layout.classList.toggle('companion-open', !collapsed);
    ui.duetBtn.classList.toggle('active', !collapsed);
    if (!collapsed) companion.refresh();
  };
  ui.duetBtn.onclick = () => { const next = !isCompanionCollapsed(); setCompanionCollapsed(next); applyCompanion(next); };

  layout.append(
    h('div.chat', {},
      h('div.row.chat-head', {},
        h('h2', {}, t('nav.chat')),
        ui.statusStrip.el,
        h('span.grow'),
        ui.modelPill,
        ui.copyChatBtn,
        ui.switchBtn, switchPopover,
        ui.readAloud, ui.autoSend,
        ui.duetBtn,
        h('span.gear-wrap', {}, ui.gear, runPopover),
        newBtn),
      ui.messages,
      h('div.composer', {}, ui.attachList,
        ui.input,
        h('div.row', {},
          h('button', { onclick: () => ui.file.click() }, `📎 ${t('chat.attach')}`), ui.file,
          ui.mic, ui.charHint, h('span.grow'),
          h('span.small.muted', {}, state.user?.username ?? ''), ui.stopBtn, ui.sendBtn))),
    companion.el);
  view.append(layout);
  applyCompanion(isCompanionCollapsed());
  // §2ba single-source-of-truth session sync. The Sessions-panel "Continue" button lives in
  // panels-work.js, which statically imports openSession from the UNVERSIONED ./chat.js, while this
  // panel runs as the VERSIONED ./chat.js?v=<ver> instance (see the cache-bust note in app.js). Those
  // are two separate module instances, each with its own in-memory `chat` object, so a sessionId
  // written by openSession never reaches THIS instance's `chat.sessionId`. That is the root cause of
  // "Continue always reopened the same chat regardless of which session I clicked" and of a freshly
  // selected session rendering empty. Both writers DO persist the pointer to localStorage, so we treat
  // localStorage as the single source of truth and re-read it on every (re)render into the chat panel.
  chat.sessionId = localStorage.getItem('mercury.session') || undefined;
  await loadHistory(ui);
  ui.statusStrip.ready(); // initial resting state: green / ready for input
  autoGrow(ui.input);
  ui.input.focus();
}
