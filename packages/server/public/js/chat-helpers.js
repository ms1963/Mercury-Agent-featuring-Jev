/**
 * Pure, DOM-free chat helpers (no imports from core.js, no localStorage/document access) so the
 * logic behind the Phase 2 chat features is unit-testable under the plain Node test env. All
 * DOM-bound wiring stays in chat.js and is covered by source-level guards in the tests.
 */
import { esc, markdown } from './markdown.js';

/** The copy-code button markup injected into each <pre>: ⧉ and the label, always visible. */
export function copyCodeButtonHtml(label = 'Copy') {
  return `<button type="button" class="copy-code" title="${esc(label)}" aria-label="${esc(label)}"><span class="copy-code-ico" aria-hidden="true">⧉</span> <span class="copy-code-label">${esc(label)}</span></button>`;
}

/**
 * Post-render pass as a PURE string transform: give every <pre> emitted by markdown() a bar with the
 * language and a copy button. Kept string-based (rather than DOM) so "post-render adds a button to each
 * code block" is directly testable. A single delegated click handler in chat.js copies the <code> text.
 */
export function wrapCodeBlocks(html, label = 'Copy') {
  const btn = copyCodeButtonHtml(label);
  return String(html ?? '').replace(/<pre(?: data-lang="([^"]*)")?>/g, (_m, lang) => `<pre class="code-block"><span class="code-head"><span class="code-lang">${lang ?? ''}</span>${btn}</span>`);
}

/**
 * Heuristic: is `text` Markdown (help topics: headings, fenced code, GitHub pipe tables) rather than
 * terminal-style column-aligned text (generated command/status listings built with String.padEnd)?
 * The latter must NOT go through markdown() — HTML collapses its multi-space padding into a run-on mess.
 */
export function looksLikeMarkdown(text) {
  const s = String(text ?? '');
  if (/^\s{0,3}#{1,6}\s/m.test(s)) return true; // Markdown heading line
  if (s.includes('```')) return true; // fenced code block
  // GitHub pipe table: at least one pipe row AND a separator row (|---|:--:|…).
  const hasPipeRow = /^\s*\|.*\|\s*$/m.test(s);
  const hasSeparator = /^\s*\|?\s*:?-{1,}:?\s*(\|\s*:?-{1,}:?\s*)+\|?\s*$/m.test(s);
  if (hasPipeRow && hasSeparator) return true;
  return false;
}

/**
 * Render a slash-/control-command output as safe HTML. Markdown-looking text (help topics) is rendered
 * through markdown() with copy-code buttons inside a `.help-topic` card. Everything else (padded,
 * column-aligned command/status listings) is preserved verbatim in a monospace `.cmd-output` <pre> so
 * its alignment survives — esc() keeps both branches XSS-safe.
 */
export function renderCommandOutput(raw, copyLabel = 'Copy', command = '') {
  const text = String(raw ?? '');
  // `/changes` shows lines of files: what looks like Markdown there is their content.
  if (command !== 'changes' && looksLikeMarkdown(text)) return `<div class="help-topic">${wrapCodeBlocks(markdown(text), copyLabel)}</div>`;
  return `<div class="cmd-output"><pre>${esc(text)}</pre></div>`;
}

/**
 * Build a plain-text transcript of a whole conversation for the "Copy whole chat" control. Each
 * message is prefixed with a clear role header and blocks are separated by a blank line, so the
 * copied text reads cleanly when pasted elsewhere. Pure (no DOM) so it is directly unit-testable;
 * chat.js collects {role, text} pairs from the rendered messages and hands them here.
 *   messages: Array<{ role?: string, text?: string, content?: string }>
 *   labels:   optional map of role -> display label (e.g. { user: 'You', assistant: 'Mercury' })
 */
export function buildTranscript(messages, labels = {}) {
  const cap = (s) => (s ? s.charAt(0).toUpperCase() + s.slice(1) : 'Message');
  const roleLabel = (role) => labels[role] || cap(String(role || '').trim());
  return (Array.isArray(messages) ? messages : [])
    .map((m) => ({ role: m && m.role, text: String((m && (m.text ?? m.content)) ?? '').trim() }))
    .filter((m) => m.text)
    .map((m) => `### ${roleLabel(m.role)}\n${m.text}`)
    .join('\n\n');
}

/** The last user-authored message text in a transcript (for Regenerate / Edit-and-resend). */
export function lastUserText(messages) {
  if (!Array.isArray(messages)) return '';
  for (let i = messages.length - 1; i >= 0; i--) {
    const m = messages[i];
    if (m && m.role === 'user' && typeof m.content === 'string' && m.content.trim()) return m.content;
  }
  return '';
}

/**
 * Collapse the raw streamed bus events into an inspectable activity trace: tool calls (with args +
 * result), subagents and guardrails. tool.result/tool.denied are folded into the matching pending
 * tool.call (same runId + name) so each tool shows name → args → result in one entry.
 */
export function buildActivityTrace(events, rootRunId) {
  const out = [];
  const isSub = (e) => (rootRunId != null && e.runId != null && e.runId !== rootRunId);
  // Calls that only read run at the same time: their results come in any order, and the id tells them apart.
  const callOf = (e, d) => (d.id != null ? out.find((x) => x.id === d.id && x.runId === e.runId)
    : [...out].reverse().find((x) => x.kind === 'tool' && x.name === d.name && x.runId === e.runId && x.result === undefined && !x.denied));
  for (const e of events || []) {
    const d = e.data || {};
    if (e.type === 'tool.call') {
      out.push({ kind: 'tool', id: d.id, name: d.name, args: d.args, sub: isSub(e), runId: e.runId, result: undefined, ok: undefined, denied: false });
    } else if (e.type === 'tool.result') {
      const match = callOf(e, d);
      if (match) { match.result = d.result ?? d.output ?? d.summary ?? d.preview; match.ok = d.ok !== false; }
      else out.push({ kind: 'tool', name: d.name, args: undefined, sub: isSub(e), runId: e.runId, result: d.result ?? d.output, ok: d.ok !== false, denied: false });
    } else if (e.type === 'tool.denied') {
      const match = d.id != null && callOf(e, d);
      if (match) Object.assign(match, { ok: false, denied: true });
      else out.push({ kind: 'tool', name: d.name, args: d.args, sub: isSub(e), runId: e.runId, result: undefined, ok: false, denied: true });
    } else if (e.type === 'tools.found') {
      out.push({ kind: 'found', name: 'find_tools', query: d.query, names: Array.isArray(d.names) ? d.names : [], sub: isSub(e), runId: e.runId });
    } else if (e.type === 'subagent.spawn') {
      out.push({ kind: 'subagent', name: d.name || d.agent || 'subagent', sub: true, runId: e.runId });
    } else if (e.type === 'guardrail') {
      out.push({ kind: 'guardrail', name: d.kind || d.rule || 'guardrail', detail: d, sub: isSub(e), runId: e.runId });
    }
  }
  return out;
}

/** The result of a step as it is shown: without the marks that tell the model where text from outside begins and ends. */
export function shownResult(result, max = 600) {
  const s = typeof result === 'string' ? result : result === undefined ? '' : JSON.stringify(result);
  return s.replace(/^<untrusted_content [^>]*>\n?/, '').replace(/\n?<\/untrusted_content[^>]*>\s*$/, '').slice(0, max);
}

/** The word for what a tool does, for the tools of everyday work: key in the catalogs and English text. */
const TOOL_WORDS = {
  read_file: ['read', 'Read'], view_image: ['read', 'Read'], notebook_read: ['read', 'Read'], list_dir: ['list', 'List'], repo_map: ['map', 'Overview of the project'],
  search_files: ['search', 'Search'], find_files: ['search', 'Search'], web_search: ['searchWeb', 'Search the web'], web_fetch: ['open', 'Open'],
  write_file: ['write', 'Write'], edit_file: ['edit', 'Edit'], multi_edit: ['edit', 'Edit'], apply_patch: ['edit', 'Edit'], notebook_edit: ['edit', 'Edit'],
  delete_file: ['delete', 'Delete'], move_file: ['move', 'Move'], terminal: ['run', 'Run'], process_start: ['run', 'Run'], run_checks: ['checks', 'Run the checks'], diagnostics: ['types', 'Check the types'],
};
const ABOUT_KEYS = ['command', 'pattern', 'glob', 'query', 'url', 'path', 'file', 'name', 'message', 'goal'];

/**
 * One line for an entry of the activity: a sign with its tone, what was done (`word` is a key under
 * `activity.` of the catalogs, `text` the English words), what it was done to (the file, the command, the search)
 * and how it ended when that is not simply well (`state`, a key as well).
 */
export function activityParts(entry) {
  const sub = !!entry.sub && entry.kind === 'tool';
  if (entry.kind === 'subagent') return { sign: '•', tone: '', word: 'subagent', text: 'Subagent', about: entry.name ?? '', sub };
  if (entry.kind === 'found') return { sign: '•', tone: '', word: 'found', text: 'Look for a tool', about: entry.names?.length ? entry.names.join(', ') : entry.query ?? '', sub: !!entry.sub };
  if (entry.kind === 'guardrail') {
    const d = entry.detail ?? {};
    if (d.layer === 'output') return { sign: '•', tone: '', word: 'secrets', text: 'Secrets hidden in the answer', about: '', sub };
    const state = d.blocked ? 'blocked' : d.unverified ? 'unchecked' : d.layer ? 'suspicious' : undefined;
    return { sign: d.blocked ? '✖' : '⚠', tone: d.blocked ? 'bad' : 'warn', word: 'guardrail', text: 'Safety check', about: d.source || d.tool || d.kind || d.rule || '', state, sub };
  }
  const [sign, tone, state] = entry.denied ? ['✖', 'bad', 'denied'] : entry.ok === false ? ['✖', 'bad', 'failed'] : entry.ok ? ['✔', 'ok'] : ['•', ''];
  let args = entry.args;
  if (typeof args === 'string') { try { args = JSON.parse(args); } catch { args = undefined; } }
  const str = (k) => (typeof args?.[k] === 'string' ? args[k].trim() : '');
  const patched = [...str('patch').matchAll(/^\*\*\* (?:Update|Add|Delete) File: (.+)$/gm)].map((m) => m[1].trim()).join(', ');
  const moved = str('from') && str('to') ? `${str('from')} → ${str('to')}` : '';
  const about = (patched || moved || str(ABOUT_KEYS.find((k) => str(k)) ?? '')).split('\n', 1)[0];
  const [word, text] = TOOL_WORDS[entry.name] ?? [undefined, String(entry.name ?? '').replaceAll('_', ' ')];
  return { sign, tone, word, text, about: about.length > 160 ? `${about.slice(0, 157)}...` : about, state, sub };
}

/**
 * Normalize the two shapes of /api/sessions into a uniform list the switcher renders:
 *  - plain list:   { sessions: [{ id, title, platform, updated_at }] }
 *  - search hits:  { hits: [{ sessionId, title, snippet, createdAt }] }
 * (Mirrors the normalization already used in panels-work.js renderSessions.)
 */
export function normalizeSessions(resp) {
  if (!resp) return [];
  if (Array.isArray(resp.sessions)) {
    return resp.sessions.map((s) => ({ id: s.id, title: s.title || s.id, platform: s.platform, updated_at: s.updated_at }));
  }
  if (Array.isArray(resp.hits)) {
    return resp.hits.map((x) => ({ id: x.sessionId, title: `${x.title ?? ''}${x.snippet ? ` — ${x.snippet}` : ''}`.trim() || x.sessionId, platform: x.platform, updated_at: x.createdAt }));
  }
  return [];
}

/** Human-readable byte size for attachment hints. */
export function formatBytes(n) {
  const b = Number(n);
  if (!Number.isFinite(b) || b < 0) return '';
  if (b < 1024) return `${b} B`;
  const units = ['KB', 'MB', 'GB', 'TB'];
  let v = b / 1024;
  let i = 0;
  while (v >= 1024 && i < units.length - 1) { v /= 1024; i++; }
  return `${v < 10 ? v.toFixed(1) : Math.round(v)} ${units[i]}`;
}

/** i18n keys for the fresh-chat empty-state example prompts (localized in both catalogs). */
export const EXAMPLE_PROMPT_KEYS = ['chat.example1', 'chat.example2', 'chat.example3', 'chat.example4'];

/**
 * Map an agent phase to its traffic-light state. Mirrors the core `trafficLight()` exactly so the
 * Web UI and the CLI agree. Semantics (user-specified, literal):
 *   RED    = busy / actively processing (thinking / streaming-response / calling-tool / waiting-for-tool)
 *   YELLOW = has NOT completed processing but needs user data/input (awaiting-user-input)
 *   GREEN  = completed all outstanding activities, ready for a NEW instruction (idle / ready / done / error)
 */
export function trafficLightState(phase) {
  if (phase === 'idle' || phase === 'ready' || phase === 'done' || phase === 'error') return 'green';
  if (phase === 'awaiting-user-input') return 'yellow';
  return 'red'; // thinking, streaming-response, calling-tool, waiting-for-tool
}

/** i18n key for a traffic-light state's label (localized in both catalogs). */
export function trafficLightLabelKey(state) {
  return state === 'green' ? 'status.tl.ready' : state === 'yellow' ? 'status.tl.waiting' : 'status.tl.busy';
}

/** i18n key for a phase's status label (localized in both catalogs). */
export function statusPhaseKey(phase) {
  return `status.phase.${String(phase || 'idle')}`;
}

/** Format a millisecond duration as a compact human string, e.g. "3.2s" or "1m04s". Mirrors the CLI. */
export function formatElapsed(ms) {
  const totalSec = Math.max(0, Number(ms) || 0) / 1000;
  if (totalSec < 60) return `${totalSec.toFixed(1)}s`;
  const m = Math.floor(totalSec / 60);
  const s = Math.floor(totalSec % 60);
  return `${m}m${String(s).padStart(2, '0')}s`;
}

/**
 * Compose the status strip text from a status snapshot. `label` is the already-localized phase
 * message to show (falls back to the status.message). `elapsedMs` ticks locally in the UI.
 */
export function statusLineText(status, label) {
  const s = status || {};
  const msg = label || s.message || '';
  const parts = [msg, `(${formatElapsed(s.elapsedMs)})`];
  if (typeof s.etaMs === 'number') parts.push(`~${formatElapsed(s.etaMs)} left`);
  return parts.filter(Boolean).join(' ');
}

/** Phases on which a turn is over (status strip should clear / stop ticking). */
export function isTerminalPhase(phase) {
  return phase === 'done' || phase === 'error';
}

/**
 * The model the next message goes to. A conversation's own model (`/model`) comes first, then the one chosen in
 * the settings of the chat, then the one for work in a project folder, then the default. In a folder that model
 * also stands in for "auto". The server decides the same way (`Agent.modelInUse`).
 */
export function modelInUse({ own, picked, inFolder, folderModel, defaultModel }) {
  const usual = (inFolder && folderModel) || defaultModel || '';
  const chosen = own || picked;
  return chosen && !(chosen === 'auto' && inFolder && folderModel) ? chosen : usual;
}
