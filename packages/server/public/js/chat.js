/** Chat panel: streaming replies, conversation switcher, per-message actions, copy-code, activity
 *  trace, run-settings popover, attachments, mic, audio playback, feedback. Dependency-free. */
import { api, apiCached, esc, h, markdown, safe, state, stream, t, toast, when } from './core.js';
import { confirmDialog, promptDialog } from './modal.js';
import { createRecognitionListener, createServerVoice, createSpeaker, createVoicePrefs, isAppleTouch, isLocalVoice, listenErrorKey, listenPath, recognitionNeedsServer, serverCan, speakableText, speechRequest, supportsSpeechRecognition, toWav } from './voice.js';
import { canOpenMicrophone, createRecorder } from './recorder.js';
import { settings } from './settings.js';
import { buildCompanionAside, isCompanionCollapsed, setCompanionCollapsed } from './companion.js';
import { changesNote, openChanges } from './changes.js';
import { changesView, checkNote, createModePicker, rememberText } from './code-mode.js';
import { FOLDER_PROMPT_KEYS, createFolderPicker } from './project-folder.js';
import {
  EXAMPLE_PROMPT_KEYS,
  activityParts,
  buildActivityTrace,
  buildTranscript,
  formatBytes,
  isTerminalPhase,
  lastUserText,
  modelInUse,
  normalizeSessions,
  renderCommandOutput,
  shownResult,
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

const chat = { sessionId: localStorage.getItem('mercury.session') || undefined, attachments: [], running: null, attach: null, recorder: null, listener: null, lastUser: '', reading: null, turnSeq: 0, model: null };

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

/** Under an answer that stops halfway: why it does, and what helps. An empty answer says so itself. */
function showCutOff(b, cut) {
  if (!cut || cut.empty) return;
  const why = cut.maxTokens
    ? t('chat.cutOff', 'The answer ends here because {model} reached its limit of {n} output tokens.').replace('{n}', Number(cut.maxTokens).toLocaleString(state.locale))
    : t('chat.cutOffPlain', 'The answer ends here because {model} reached its output limit.');
  b.body.after(h('p.small.cut-off', { role: 'note' }, h('strong', {}, why.replace('{model}', cut.model)), ' ',
    t('chat.cutOffHelp', 'Write "continue" to get the rest, or raise "Maximum output tokens" for this model under Operate, LLM.')));
}

const LIMITS = { steps: ['chat.limitSteps', 'the limit of {n} steps is reached'], time: ['chat.limitTime', 'the limit of {n} minutes is reached'], tokens: ['chat.limitTokens', 'the limit of {n} tokens is reached'], cost: ['chat.limitCost', 'the limit of ${n} is reached'], repeat: ['chat.limitRepeat', 'the same step gave the same result again and again'] };

/** Under an answer that is not the end of the work: which limit stopped it, and a button to go on. */
function showLimit(ui, b, limit) {
  if (!LIMITS[limit?.kind]) return;
  const [key, text] = LIMITS[limit.kind];
  const why = t(key, text).replace('{n}', Number(limit.max ?? 0).toLocaleString(state.locale));
  b.body.after(h('div.cut-off.stopped-at', { role: 'note' },
    h('span.small', {}, h('strong', {}, t('chat.limitTitle', 'The work is not finished:')), ' ', why, '.'),
    h('button.small', { type: 'button', onclick: (e) => { if (chat.running) return; e.currentTarget.remove(); void send(ui, t('chat.goOnText', 'continue')); } }, `▶ ${t('chat.goOn', 'Continue')}`)));
}

/**
 * Under an answer about a project: the files it changed, and whether that was checked (tests, linter, types).
 * The check is only there for conversations in code mode.
 */
function showWork(b, { changes, check } = {}, runId) {
  const sessionId = chat.sessionId;
  const notes = [changesNote(changes, () => openChanges({ sessionId, runId })), checkNote(check)].filter(Boolean);
  if (notes.length) b.meta.before(h('div.work-notes', {}, ...notes));
}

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

/** Save a file Mercury offers in an answer. A plain link cannot send the token, so the file is fetched here. */
async function downloadAttachment(link) {
  const res = await api(new URL(link.href, location.href).pathname, { raw: true });
  const named = /filename\*=UTF-8''([^;]+)/i.exec(res.headers.get('content-disposition') ?? '')?.[1];
  const url = URL.createObjectURL(await res.blob());
  const a = h('a', { href: url, download: named ? decodeURIComponent(named) : link.textContent.trim() });
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}

/** Render a control-command output (help/tools/queue/…): monospace card or formatted help markdown. */
const renderCommand = (text, command) => renderCommandOutput(text, t('chat.copyCode'), command);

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

/** Show for a moment, on the button itself, that something was copied: check mark, colour and word. */
function flashCopied(btn, icoEl, labelEl) {
  if (btn.classList.contains('copied')) return;
  const before = { icon: icoEl.textContent, label: labelEl?.textContent };
  btn.classList.add('copied');
  icoEl.textContent = '✓';
  if (labelEl) labelEl.textContent = t('chat.copiedShort');
  setTimeout(() => { icoEl.textContent = before.icon; if (labelEl) labelEl.textContent = before.label; btn.classList.remove('copied'); }, 1500);
}

/** What an answer took. The price only when it is known: for many services it is not, and `$0.0000` reads like free. */
function usageLine({ model, pattern, usage }) {
  const tokens = `${(usage.inputTokens + usage.outputTokens).toLocaleString(state.locale)} tok`;
  return [model, pattern, tokens, usage.cost > 0 && `$${usage.cost.toFixed(4)}`].filter(Boolean).join(' · ');
}

/**
 * Build a copy button (⧉ and word) that copies getText() to the clipboard on click and says so on the
 * button and in a toast. On failure it shows an error toast and leaves the button unchanged. Accessible:
 * title + aria-label + keyboard-focusable (native <button>).
 */
export function copyButton(getText, label = t('chat.copy'), cls = 'ghost msg-action') {
  const icoEl = h('span.msg-action-ico', { 'aria-hidden': 'true' }, '⧉');
  const txt = h('span.msg-action-label', {}, label);
  const btn = h('button', { class: cls, type: 'button', title: label, 'aria-label': label }, icoEl, txt);
  btn.onclick = safe(async () => {
    let ok = false;
    try { ok = await copyText(getText()); } catch { ok = false; }
    if (!ok) return toast(t('common.error'), true);
    flashCopied(btn, icoEl, txt);
    toast(t('chat.copied'));
  });
  return btn;
}

/** The text of every message as Mercury sent it, by its element in the chat. */
const bubbles = new WeakMap();

/** Collect the conversation as {role, text} pairs: the original text, not the labels and buttons around it. */
function collectMessages(ui) {
  return [...ui.messages.querySelectorAll('.msg')].map((el) => {
    const role = el.classList.contains('user') ? 'user' : el.classList.contains('assistant') ? 'assistant' : 'system';
    return { role, text: String(bubbles.get(el)?.raw ?? el.querySelector('.body')?.innerText ?? '').trim() };
  });
}

function bubble(role, text) {
  const body = h('div.body', { html: renderBody(text) });
  const extra = h('div.extra');
  const activity = h('div.activity-wrap');
  const meta = h('div.meta');
  const actions = h('div.msg-actions');
  const el = h(`div.msg.${role}`, {}, extra, activity, body, meta, actions);
  const b = { el, body, meta, extra, activity, actions, events: [], raw: text };
  bubbles.set(el, b);
  return b;
}

/** An answer that has not started yet. */
function waitingBubble() {
  const b = bubble('assistant', `_${t('chat.thinking')}_`);
  b.raw = '';
  return b;
}

/** Stop reading aloud; the button of the answer that was being read shows the loudspeaker again. */
function stopReading() {
  const { reading } = chat;
  chat.reading = null;
  speaker.cancel();
  reading?.show(false);
}

/** After the messages were replaced: go on only if the answer being read is still there to be stopped. */
function stopReadingIfGone() {
  if (chat.reading && !chat.reading.btn.isConnected) stopReading();
}

/**
 * The button under every answer that reads it aloud; a second press stops. It does not depend on the
 * loudspeaker at the top right, which only decides whether new answers are read without a press.
 */
function readButton(b) {
  const ico = h('span.msg-action-ico');
  const txt = h('span.msg-action-label');
  const btn = h('button.ghost.msg-action.voice-reply-btn', { type: 'button' }, ico, txt);
  const show = (on) => {
    btn.classList.toggle('speaking', on);
    ico.textContent = on ? '⏹' : '🔊';
    txt.textContent = on ? t('chat.stopReadingShort') : t('chat.playReplyShort');
    btn.title = on ? t('chat.stopReading') : t('chat.playReply');
    btn.setAttribute('aria-label', btn.title);
  };
  show(false);
  b.read = () => {
    stopReading();
    const text = speakableText(b.raw);
    if (!text) return false;
    const reading = { btn, show, text };
    chat.reading = reading;
    show(true);
    speaker.speak(b.raw, { onEnd: () => { if (chat.reading === reading) stopReading(); } });
    return true;
  };
  btn.onclick = safe(() => {
    serverVoice.unlock();
    if (chat.reading?.btn === btn) stopReading();
    else if (!b.read()) toast(t('chat.nothingToRead'), true);
  });
  // The conversation was drawn again while this answer is being read: its new button can stop it.
  if (chat.reading && !chat.reading.btn.isConnected && chat.reading.text === speakableText(b.raw)) {
    chat.reading.show(false);
    Object.assign(chat.reading, { btn, show });
    show(true);
  }
  return btn;
}

function feedbackButtons(runId) {
  const make = (positive) => h('button.ghost', { type: 'button', title: t(positive ? 'chat.good' : 'chat.bad'), 'aria-label': t(positive ? 'chat.good' : 'chat.bad') }, positive ? '👍' : '👎');
  const buttons = [make(true), make(false)];
  buttons.forEach((btn, i) => {
    btn.onclick = safe(async () => {
      await api(`/api/runs/${runId}/feedback`, { body: { positive: i === 0 } });
      buttons.forEach((b) => b.classList.toggle('active', b === btn));
      toast(t('common.saved'));
    });
  });
  return buttons;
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

/** Actions under every answer: read aloud, copy, regenerate (resend last user turn), edit-and-resend. */
function fillAssistantActions(b, ui) {
  const copy = copyButton(() => b.raw);
  const regen = h('button.ghost.msg-action', { title: t('chat.regenerate'), onclick: () => regenerate(ui) }, '↻');
  const edit = h('button.ghost.msg-action', { title: t('chat.editResend'), onclick: () => editResend(ui) }, '✎');
  b.actions.replaceChildren(readButton(b), copy, regen, edit);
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

/** What is left of an approval card once it is decided: one line with the decision. */
function approvalResult(card, approved, always) {
  const word = !approved ? t('chat.denied') : always ? t('code.allowed', 'allowed from now on') : t('chat.approved');
  const { what, about } = card.dataset;
  card.classList.add('decided');
  card.replaceChildren(h(`span.step-sign.${approved ? 'ok' : 'bad'}`, { 'aria-hidden': 'true' }, approved ? '✔' : '✖'),
    h('span.step-text', {}, what || t('chat.approvalNeeded'), about ? ' ' : null, about ? h('code', {}, about) : null),
    h('span.decision' + (approved ? '' : '.bad'), {}, word));
}

function approvalCard(d) {
  const isCode = d.kind === 'code';
  const changes = changesView(d);
  const files = (d.preview ?? []).map((p) => p.path).join(', ');
  // A command is asked for by its own words; other code by what it is.
  const command = isCode && typeof d.args?.command === 'string' ? d.args.command.trim().split('\n')[0] : '';
  const what = command ? t('code.command', 'Command') : isCode ? t('chat.codeExecution', 'Code execution') : changes ? t('code.change', 'Change') : d.title;
  const about = command.length > 120 ? `${command.slice(0, 117)}...` : command || (changes ? files : '');
  const title = command ? t('code.commandAsk', 'May Mercury run this command?') : isCode ? t('chat.codeApprovalNeeded', 'Code execution needs your approval') : changes ? t('code.changeAsk', 'May Mercury make this change?') : `${t('chat.approvalNeeded')}: ${d.title}`;
  const card = h('div.approval' + (isCode ? '.approval-code' : ''), { 'data-approval-id': d.id, 'data-what': what, 'data-about': about },
    h('strong', {}, title),
    d.tool && !command && !changes ? h('div.small.muted', {}, h('code', {}, d.tool)) : null);
  // For a code-execution approval, show the actual code/command the agent wants to run.
  if (isCode) card.append(h('pre.approval-codeblock', {}, h('code', {}, approvalCodeText(d))));
  else card.append(changes ?? h('div.small', {}, d.detail));
  const resolve = (approved, always) => safe(async () => {
    await api(`/api/approvals/${d.id}`, { body: { approved, always } });
    approvalResult(card, approved, always);
  });
  const always = rememberText(d.remember);
  card.append(h('div.row.approval-actions', {},
    h('button.primary', { onclick: resolve(true) }, t('chat.approve')),
    always ? h('button.approval-always', { title: t('code.allowHint', 'For the rest of this conversation'), onclick: resolve(true, true) }, always) : null,
    h('button', { onclick: resolve(false) }, t('chat.deny'))));
  return card;
}

/** Reflect an approval.resolved event (resolved elsewhere, by timeout, or on re-attach) in its card. */
function markApprovalResolved(b, d) {
  const card = b.extra.querySelector(`[data-approval-id="${d.id}"]`);
  if (card) approvalResult(card, !!d.approved, d.always);
}

/** Build the collapsible Activity strip from the accumulated bus events. */
function renderActivity(b, rootRun) {
  const trace = buildActivityTrace(b.events, rootRun);
  if (!trace.length) { b.activity.replaceChildren(); return; }
  // What the reader has opened stays open while the next steps arrive.
  const before = b.activity.querySelector('details.activity');
  const opened = new Set([...b.activity.querySelectorAll('.activity-item')].flatMap((row, i) => (row.open ? [i] : [])));
  const list = h('div.activity-list');
  for (const [i, entry] of trace.entries()) {
    const p = activityParts(entry);
    const args = typeof entry.args === 'string' ? entry.args : entry.args === undefined ? '' : JSON.stringify(entry.args);
    const row = h('details.activity-item' + (p.sub ? '.sub' : ''), {}, h('summary', { title: entry.name },
      h('span.step-sign' + (p.tone ? `.${p.tone}` : ''), { 'aria-hidden': 'true' }, p.sign),
      h('span.step-text', {}, p.word ? t(`activity.${p.word}`, p.text) : p.text, p.about ? ' ' : null, p.about ? h('code', {}, p.about) : null),
      p.state ? h(`span.decision.${p.tone}`, {}, t(`activity.${p.state}`, p.state)) : null));
    row.open = opened.has(i);
    if (args) row.append(h('div.activity-detail', {}, h('span.muted', {}, t('chat.args')), h('pre', {}, args)));
    const result = shownResult(entry.result);
    if (result) row.append(h('div.activity-detail', {}, h('span.muted', {}, t('chat.result')), h('pre', {}, result)));
    list.append(row);
  }
  // Expandable "all events" view with the fuller streamed list.
  const wasRaw = before?.querySelector('details.activity-raw')?.open;
  const raw = h('details.activity-raw', {}, h('summary', {}, t('chat.allEvents')),
    h('div.events', {}, ...b.events.map((e) => h('div', {}, `${e.type} ${JSON.stringify(e.data || {}).slice(0, 240)}`))));
  const details = h('details.activity', {}, h('summary', {}, `${t('chat.activity')} (${trace.length})`), list, raw);
  details.open = !!before?.open;
  raw.open = !!wasRaw;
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

async function send(ui, text) {
  if (!text.trim() || chat.running) return;
  // Monotonic turn token: lets stream callbacks below (run.start persist, done handler, queue
  // poller) detect that the user has since switched/created a session and skip re-pointing
  // chat.sessionId. We deliberately do NOT abort the old stream — the old session's answer must
  // still be written server-side; we only stop a stale stream from stealing the active pointer.
  const myTurn = (chat.turnSeq += 1);
  const setSessionIfCurrent = (id) => { if (id && chat.turnSeq === myTurn) setSession(id); };
  ui.clearEmpty();
  chat.lastUser = text;
  const opts = Object.fromEntries(['model', 'pattern', 'personality'].map((k) => [k, ui[k].value || undefined]));
  if (chat.model) opts.model = undefined; // the conversation has its own (`/model`)
  const userB = bubble('user', text);
  if (chat.attachments.length) userB.meta.append(...chat.attachments.map((a) => h('span.chip', {}, `📎 ${a.name}`)));
  fillUserActions(userB);
  ui.messages.append(userB.el);
  const b = waitingBubble();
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
    // A conversation keeps its project folder on the server; only the first message has to name it.
    const folder = chat.sessionId ? undefined : (ui.folder.current ?? undefined);
    const codeMode = folder && ui.mode.current ? ui.mode.current : undefined;
    await stream('/api/chat', { message: text, stream: true, sessionId: chat.sessionId, folder, codeMode, attachments, ...opts }, (type, d) => {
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
        // `/folder` chose another project folder; `/new` started a conversation without one.
        if (chat.turnSeq === myTurn && (d.data?.folder !== undefined || d.command === 'new')) {
          ui.folder.show(d.data?.folder, d.data?.code);
          if (d.data?.folder) ui.folder.refresh().catch(() => {});
        } else if (chat.turnSeq === myTurn && d.data?.code !== undefined) ui.mode.show(d.data.code, !!ui.folder.current); // `/code`
        if (chat.turnSeq === myTurn && (d.data?.model !== undefined || d.command === 'new')) ui.showModel(d.data?.model); // `/model`
        // Turn was queued behind an in-flight turn on this session: no answer streamed here.
        // Surface a notice and poll the queue so the background answer appears when it finishes.
        if (d.queued) { surfaceQueued(ui, b, d.sessionId || chat.sessionId, myTurn); return; }
        b.raw = d.output || out;
        // Control-command outputs (help/tools/queue/…) have NO run → d.runId is undefined; render them
        // in the alignment-preserving command card. /retry and /<skill> set d.runId → normal markdown.
        const isCmd = !!d.command && !d.runId;
        b.body.innerHTML = isCmd ? renderCommand(b.raw, d.command) : renderBody(b.raw);
        hydrateAttachments(b.body);
        showCutOff(b, d.cutOff);
        showLimit(ui, b, d.limit);
        showWork(b, d, d.runId);
        if (d.usage) b.meta.append(h('span', {}, usageLine(d)));
        if (d.runId) b.meta.append(...feedbackButtons(d.runId));
        if (d.receipt) attachReceipt(b, d.receipt);
        fillAssistantActions(b, ui);
        if (voicePrefs.autospeak) b.read();
      } else if (type === 'error') b.body.innerHTML = `<span class="error">${esc(t('common.error'))}: ${esc(d.error)}</span>`;
      ui.messages.scrollTop = ui.messages.scrollHeight;
    }, controller.signal);
  } catch (err) {
    if (err.name !== 'AbortError') b.body.innerHTML = `<span class="error">${esc(err.message)}</span>`;
    else if (out.trim()) fillAssistantActions(b, ui); // stopped halfway: what is there can be read and copied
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
    b = waitingBubble();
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
          bb.body.innerHTML = isCmd ? renderCommand(bb.raw, d.command) : renderBody(bb.raw);
          hydrateAttachments(bb.body);
          showCutOff(bb, d.cutOff);
          showLimit(ui, bb, d.limit);
          showWork(bb, d, d.runId);
          if (d.usage) bb.meta.append(h('span', {}, usageLine(d)));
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
    stopReadingIfGone();
    return;
  }
  if (!r || !r.messages) { setSession(undefined); return ui.showEmpty(); }
  ui.folder.show(r.session?.folder, r.session?.code);
  ui.showModel(r.session?.model);
  ui.messages.replaceChildren();
  // v5.16.0: run receipts keyed by run id, and since v6.6.1 the notes under an answer. A run can leave several
  // assistant messages; both go under the LAST shown one of that run (the final reply), like in the live chat.
  const receipts = r.receipts || {}, notes = r.notes || {};
  const lastOfRun = new Map();
  r.messages.forEach((m, i) => {
    if (m.role === 'assistant' && m.run_id && (receipts[m.run_id] || notes[m.run_id]) && m.content && m.content.trim()) lastOfRun.set(m.run_id, i);
  });
  for (const [i, m] of r.messages.entries()) {
    // Skip empty assistant bubbles (intermediate tool-step turns carry no reply text) so a blank
    // bubble never appears in restored history — double-safety with the server-side filter.
    if (m.role === 'assistant' && !(m.content && m.content.trim())) continue;
    const b = bubble(m.role, m.content);
    hydrateAttachments(b.body); // media in restored history needs the authenticated blob swap too
    if (m.role === 'assistant') {
      if (m.run_id && lastOfRun.get(m.run_id) === i) {
        showCutOff(b, notes[m.run_id]?.cutOff);
        if (i === r.messages.length - 1) showLimit(ui, b, notes[m.run_id]?.limit);
        showWork(b, notes[m.run_id], m.run_id);
        if (receipts[m.run_id]) attachReceipt(b, receipts[m.run_id]);
      }
      fillAssistantActions(b, ui);
    } else if (m.role === 'user') {
      fillUserActions(b);
    }
    ui.messages.append(b.el);
  }
  stopReadingIfGone();
  chat.lastUser = lastUserText(r.messages);
  if (!r.messages.length && !r.running) ui.showEmpty();
  ui.messages.scrollTop = ui.messages.scrollHeight;
  // The session still has a background turn generating (the user had switched away): re-attach to
  // the live agent to replay its partial output and continue streaming to completion.
  if (r.running) attachToSession(ui, chat.sessionId);
}

/** Submit a message through the same path the Send button uses (so auto-send is identical to a click). */
function submit(ui, text) {
  if (!text || !text.trim() || chat.running) return;
  ui.input.value = '';
  autoGrow(ui.input);
  updateCharHint(ui);
  send(ui, text);
}

/** Handle a finished transcription: drop into the input, and auto-send hands-free when enabled. */
function onTranscript(ui, text) {
  const clean = (text || '').trim();
  if (!clean) return;
  if (voicePrefs.autosend) {
    submit(ui, clean);
  } else {
    ui.input.value = (ui.input.value ? ui.input.value + ' ' : '') + clean;
    autoGrow(ui.input);
    updateCharHint(ui);
    ui.input.focus();
  }
}

/** Show/clear the "listening" state on the mic button; the hint stands where the prompt will be. */
function setMicState(ui, listening, hint) {
  ui.mic.textContent = listening ? '🔴' : '🎤';
  ui.mic.title = listening ? t('chat.listening') : t('chat.record');
  ui.mic.classList.toggle('listening', !!listening);
  ui.input.placeholder = hint ?? (listening ? t('chat.listening') : t('chat.placeholder'));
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
      // The browser cannot do it: from now on record here and let the server listen.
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
      if (code === 'aborted') return; // stopped without a word: the same as silence
      silent = false;
      if (canRecord && recognitionNeedsServer(code)) { chat.recognitionBroken = true; record = true; return; }
      toast(t(listenErrorKey(code)), true);
    },
  });
  chat.listener.start();
}

/** Record until the user pauses or clicks again, and let the server write down what was said. */
async function startRecording(ui) {
  const recorder = createRecorder();
  chat.recorder = recorder;
  let r;
  try {
    r = await recorder.record({
      onOpen: (auto) => setMicState(ui, true, auto === null ? undefined : t(auto ? 'voice.recordingPause' : 'voice.recording')),
      onLevel: (level) => ui.mic.style.setProperty('--mic-level', level.toFixed(2)),
    });
  } finally {
    chat.recorder = null;
    setMicState(ui, false);
  }
  if (r.problem) return toast(t(listenErrorKey(r.problem)), true);
  if (!r.blob) return;
  ui.input.placeholder = t('chat.transcribing');
  try {
    const blob = (await voiceServer())?.stt?.wav ? await toWav(r.blob) : r.blob;
    const path = `/api/voice/transcribe${voiceChoice.listen === 'local' ? '?provider=local' : ''}`;
    const { text } = await api(path, { body: blob });
    if (text?.trim()) onTranscript(ui, text);
    else toast(t(listenErrorKey('empty')), true);
  } finally {
    // The next recording may already be running and shows its own hint.
    if (!chat.recorder && !chat.listener?.active) setMicState(ui, false);
  }
}

/** Microphone button: start, or stop what is running. Settings → Voice can fix the way it listens. */
async function micClick(ui) {
  serverVoice.unlock();
  if (chat.listener?.active) return chat.listener.stop();
  if (chat.recorder) return chat.recorder.stop();
  if (chat.micStarting) return;
  chat.micStarting = true;
  const wish = voiceChoice.listen;
  let canRecord;
  let path;
  try {
    stopReading(); // otherwise the microphone hears the answer
    const server = await voiceServer();
    canRecord = serverCan('stt', wish, server);
    path = listenPath({
      wish, canRecord, own: canRecord && isLocalVoice(wish, server?.stt),
      canRecognise: supportsSpeechRecognition(), broken: chat.recognitionBroken, appleTouch: isAppleTouch() && canOpenMicrophone(),
    });
  } finally {
    chat.micStarting = false;
  }
  if (path === 'record') return startRecording(ui);
  if (path === 'recognise') return startRecognition(ui, canRecord && wish !== 'browser');
  toast(t(path === 'missing' ? 'voice.errLocalMissing' : 'voice.errNoService'), true);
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
 * the anchor's right edge (or left-aligned, with data-align="start"), then clamp it inside the viewport so it never overflows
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
  let left = pop.dataset.align === 'start' ? a.left : a.right - pw;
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
  const modelOpts = [...new Set([models.folderModel, models.defaultModel, ...(models.profiles || []).map((p) => p.id ?? p.name ?? p), ...models.providers.map((p) => `${p}/`)].filter((x) => typeof x === 'string' && !x.endsWith('/')))];
  const ui = {
    messages: h('div.messages'),
    input: h('textarea', { placeholder: t('chat.placeholder'), title: t('chat.newLine', 'Shift+Enter starts a new line'), rows: 1 }),
    model: select(modelOpts, t('chat.model')),
    pattern: select(models.patterns || [], t('chat.pattern')),
    personality: select(models.personalities || [], t('chat.personality')),
    codeModel: h('select', { title: t('chat.codeModelHelp', 'Your model for all conversations with a project folder, in the cloud or on your own computer') },
      h('option', { value: '' }, `${t('chat.default')} (${models.usualFolderModel ?? models.defaultModel ?? ''})`), modelOpts.map((v) => h('option', { value: v }, v))),
    codeModelNote: h('p.small.muted.code-model-note', {}, t('chat.codeModelHelp', 'Your model for all conversations with a project folder, in the cloud or on your own computer')),
    attachList: h('div.attachments'),
    file: h('input', { type: 'file', multiple: true, hidden: true }),
    mic: h('button', { title: t('chat.record') }, '🎤'),
    readAloud: h('button.ghost', {}, '🔇'),
    autoSend: h('button.ghost', {}, '🖐'),
    charHint: h('span.small.muted.char-hint'),
    modelPill: h('button.model-pill', { type: 'button' }),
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

  // ---- Project folder ------------------------------------------------------
  const popover = { toggle: togglePopover, close: closePopover, position: positionPopover };
  ui.mode = createModePicker({ sessionId: () => chat.sessionId, popover });
  ui.folder = createFolderPicker({
    sessionId: () => chat.sessionId,
    popover,
    mode: ui.mode,
    showChanges: () => openChanges({ sessionId: chat.sessionId }),
    onChange: () => { updatePill(); if (ui.messages.querySelector('.empty-state')) ui.showEmpty(); },
  });

  // ---- Empty state (fresh chat) --------------------------------------------
  ui.showEmpty = () => {
    if (ui.messages.querySelector('.msg')) return;
    const examples = (ui.folder.current ? FOLDER_PROMPT_KEYS : EXAMPLE_PROMPT_KEYS).map((k) => h('button.example', {
      onclick: () => { ui.input.value = t(k); autoGrow(ui.input); updateCharHint(ui); ui.input.focus(); },
    }, t(k)));
    ui.messages.replaceChildren(h('div.empty-state', {},
      h('div.empty-title', {}, ui.folder.current ?? t('chat.emptyTitle')),
      h('div.empty-sub.muted', {}, ui.folder.current ? t('folder.emptySub', 'Mercury works in this project folder. Say what to do, or try one of these:') : t('chat.emptySub')),
      h('div.examples', {}, ...examples)));
    stopReadingIfGone();
  };
  ui.clearEmpty = () => { ui.messages.querySelector('.empty-state')?.remove(); };

  // ---- Run-settings popover + model pill -----------------------------------
  function updatePill() {
    const where = { inFolder: !!ui.folder.current, folderModel: models.folderModel, defaultModel: models.defaultModel };
    const usual = modelInUse(where);
    const model = modelInUse({ own: chat.model, picked: settings.model, ...where }) || t('chat.default');
    ui.model.options[0].textContent = `${t('chat.model')}: ${t('chat.default')}${usual ? ` (${usual})` : ''}`;
    ui.modelPill.textContent = model;
    ui.modelPill.title = `${t('chat.model')}: ${model}. ${t('chat.modelChange', 'Click to choose another one')}`;
    ui.modelPill.setAttribute('aria-label', ui.modelPill.title);
  }
  /** The model this conversation got with `/model`, or none. */
  ui.showModel = (own) => {
    chat.model = own || null;
    const chosen = chat.model ?? settings.model ?? '';
    if (![...ui.model.options].some((o) => o.value === chosen)) ui.model.append(h('option', { value: chosen }, chosen)); // `/model` takes any
    ui.model.value = chosen;
    updatePill();
  };
  for (const k of ['model', 'pattern', 'personality']) ui[k].onchange = () => { settings[k] = ui[k].value; updatePill(); };
  ui.codeModel.value = models.ownFolderModel ?? '';
  // Kept with the account, so the command line and the editor use it, too.
  ui.codeModel.onchange = safe(async () => {
    const r = await api('/api/models/code', { method: 'PUT', body: { model: ui.codeModel.value || null } });
    models.folderModel = r.model;
    ui.codeModelNote.textContent = r.note || t('chat.codeModelHelp', 'Your model for all conversations with a project folder, in the cloud or on your own computer');
    updatePill();
  });
  // A choice here holds for all conversations of this browser. One that had its own model follows it from now on.
  ui.model.onchange = safe(async () => {
    settings.model = ui.model.value;
    const had = chat.model;
    chat.model = null;
    updatePill();
    if (had && chat.sessionId) await api(`/api/sessions/${chat.sessionId}`, { method: 'PATCH', body: { model: null } });
  });
  ui.showModel(null);
  const runPopover = h('div.popover.hidden', {},
    h('div.popover-row', {}, h('label', {}, t('chat.model')), ui.model),
    h('div.popover-row', {}, h('label', {}, t('chat.codeModel', 'Model for code')), ui.codeModel),
    ui.codeModelNote,
    h('div.popover-row', {}, h('label', {}, t('chat.pattern')), ui.pattern),
    h('div.popover-row', {}, h('label', {}, t('chat.personality')), ui.personality));
  ui.gear.onclick = () => togglePopover(runPopover, ui.gear);
  ui.modelPill.onclick = () => togglePopover(runPopover, ui.modelPill);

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
        if (s.id === chat.sessionId) { setSession(undefined); ui.folder.show(null); ui.showModel(null); ui.messages.replaceChildren(); ui.showEmpty(); }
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
    else stopReading();
    ui.renderReadAloud();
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
  ui.input.oninput = () => { autoGrow(ui.input); updateCharHint(ui); };
  ui.sendBtn.onclick = () => {
    const text = ui.input.value;
    // The message stays in the box: Mercury cannot work in a folder that is not complete.
    if (ui.folder.copying && !text.trim().startsWith('/')) return toast(t('folder.wait', 'The repository is still being copied into the project folder. Try again in a moment.'), true);
    ui.input.value = '';
    autoGrow(ui.input);
    updateCharHint(ui);
    send(ui, text);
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
    if (!ok) return toast(t('common.error'), true);
    flashCopied(ui.copyChatBtn, ui.copyChatBtn.querySelector('.copy-chat-ico'), ui.copyChatBtn.querySelector('.copy-chat-label'));
    toast(t('chat.copiedChat'));
  });

  // One handler for what markdown() puts into the messages: copy buttons of code blocks and file links.
  ui.messages.addEventListener('click', safe(async (e) => {
    const link = e.target.closest?.('a.attachment-link');
    if (link) {
      e.preventDefault();
      return downloadAttachment(link);
    }
    const btn = e.target.closest?.('.copy-code');
    const code = btn?.closest('pre')?.querySelector('code');
    if (!code) return;
    if (!(await copyText(code.textContent))) return toast(t('common.error'), true);
    flashCopied(btn, btn.querySelector('.copy-code-ico'), btn.querySelector('.copy-code-label'));
  }));

  const newBtn = h('button', { onclick: () => { chat.turnSeq += 1; setSession(undefined); chat.lastUser = ''; ui.folder.show(null); ui.showModel(null); ui.messages.replaceChildren(); ui.showEmpty(); } }, t('chat.newSession'));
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
          h('button', { onclick: () => ui.file.click(), 'aria-label': t('chat.attach') }, '📎', h('span.attach-label', {}, ` ${t('chat.attach')}`)), ui.file,
          ui.folder.button, ui.folder.popover, ui.mode.button, ui.mode.popover,
          ui.mic, ui.charHint, h('span.grow'),
          h('span.small.muted.composer-user', {}, state.user?.username ?? ''), ui.stopBtn, ui.sendBtn))),
    companion.el);
  view.append(layout);
  applyCompanion(isCompanionCollapsed());
  // The conversation to show is the one in localStorage: the Sessions panel ("Continue") and other tabs write it there.
  chat.sessionId = localStorage.getItem('mercury.session') || undefined;
  await loadHistory(ui);
  ui.statusStrip.ready(); // initial resting state: green / ready for input
  autoGrow(ui.input);
  ui.input.focus();
}
