/**
 * Web UI Phase 2 — Chat: richer safe Markdown (pipe tables + HTML-escaping), copy-code post-render,
 * per-message action helpers, the activity/thinking trace, the conversation-switcher list
 * normalization, and composer helpers.
 *
 * As in Phase 1, the browser SPA is dependency-free vanilla JS. The Phase 2 logic was deliberately
 * extracted into pure, DOM-free modules (markdown.js, chat-helpers.js) so it can be imported and
 * unit-tested directly under the plain Node test env (no jsdom dev-dep). The DOM-bound wiring
 * (chat.js) imports core.js, which touches localStorage/document at module load and cannot run
 * here, so it is covered by source-level regression guards instead.
 */
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

import { esc, markdown } from '../packages/server/public/js/markdown.js';
import {
  EXAMPLE_PROMPT_KEYS,
  activityParts,
  shownResult,
  buildActivityTrace,
  buildTranscript,
  copyCodeButtonHtml,
  formatBytes,
  lastUserText,
  looksLikeMarkdown,
  normalizeSessions,
  renderCommandOutput,
  wrapCodeBlocks,
} from '../packages/server/public/js/chat-helpers.js';

const here = dirname(fileURLToPath(import.meta.url));
const publicJs = join(here, '..', 'packages', 'server', 'public', 'js');

describe('markdown — GitHub pipe tables', () => {
  it('renders a pipe table into a safe <table> with headers and cells', () => {
    const md = ['| Name | Age |', '| --- | --- |', '| Alice | 30 |', '| Bob | 25 |'].join('\n');
    const html = markdown(md);
    expect(html).toContain('<table>');
    expect(html).toContain('<thead>');
    expect(html).toContain('<th>Name</th>');
    expect(html).toContain('<th>Age</th>');
    expect(html).toContain('<td>Alice</td>');
    expect(html).toContain('<td>25</td>');
    expect(html).toContain('class="table-wrap"');
  });

  it('honours column alignment markers', () => {
    const md = ['| L | C | R |', '| :--- | :---: | ---: |', '| a | b | c |'].join('\n');
    const html = markdown(md);
    expect(html).toContain('style="text-align:left"');
    expect(html).toContain('style="text-align:center"');
    expect(html).toContain('style="text-align:right"');
  });

  it('pads short rows and tolerates missing outer pipes', () => {
    const md = ['a | b | c', '--- | --- | ---', '1 | 2'].join('\n');
    const html = markdown(md);
    // Row had only two cells but the header has three → a third empty cell is padded in.
    expect((html.match(/<td/g) || []).length).toBe(3);
    expect(html).toContain('<td>1</td>');
  });

  it('escapes HTML inside table cells (XSS-safe)', () => {
    const md = ['| h |', '| --- |', '| <img src=x onerror=alert(1)> |'].join('\n');
    const html = markdown(md);
    expect(html).not.toContain('<img');
    expect(html).toContain('&lt;img');
  });

  it('does not treat a non-separator second line as a table', () => {
    const md = ['| not | a table |', 'just text on the next line'].join('\n');
    const html = markdown(md);
    expect(html).not.toContain('<table>');
  });
});

describe('markdown — safety & preserved behaviour', () => {
  it('escapes raw HTML in paragraphs', () => {
    expect(markdown('<script>alert(1)</script>')).not.toContain('<script>');
    expect(markdown('<b>x</b>')).toContain('&lt;b&gt;');
  });

  it('renders headings as bold, keeps inline code, bold, italics and http links', () => {
    expect(markdown('# Title')).toContain('<strong>Title</strong>');
    expect(markdown('use `npm run build`')).toContain('<code>npm run build</code>');
    expect(markdown('**bold**')).toContain('<strong>bold</strong>');
    expect(markdown('a *word* here')).toContain('<em>word</em>');
    expect(markdown('[site](https://example.com)')).toContain('<a href="https://example.com"');
  });

  it('does not create anchors for non-http(s) schemes', () => {
    const html = markdown('[x](javascript:alert(1))');
    expect(html).not.toContain('<a ');
  });

  it('renders fenced code blocks and escapes their content', () => {
    const html = markdown('```\n<b>&</b>\n```');
    expect(html).toContain('<pre><code>');
    expect(html).toContain('&lt;b&gt;&amp;&lt;/b&gt;');
  });

  it('renders unordered lists', () => {
    const html = markdown('- one\n- two');
    expect(html).toContain('<ul>');
    expect(html).toContain('<li>one</li>');
  });

  it('esc() escapes the five significant characters', () => {
    expect(esc(`<>&"'`)).toBe('&lt;&gt;&amp;&quot;&#39;');
  });
});

describe('copy-code post-render', () => {
  it('injects a copy button into every fenced code block', () => {
    const html = markdown('```\na\n```\n\ntext\n\n```\nb\n```');
    const wrapped = wrapCodeBlocks(html, 'Copy code');
    expect((wrapped.match(/class="copy-code"/g) || []).length).toBe(2);
    expect(wrapped).toContain('<pre class="code-block">');
  });

  it('leaves content without code blocks untouched', () => {
    const html = markdown('just a paragraph');
    expect(wrapCodeBlocks(html, 'Copy')).toBe(html);
  });

  it('escapes the (translatable) button label into the title/aria attributes', () => {
    const btn = copyCodeButtonHtml('<x>');
    expect(btn).toContain('title="&lt;x&gt;"');
    expect(btn).toContain('aria-label="&lt;x&gt;"');
    expect(btn).toContain('class="copy-code"');
  });
});

describe('per-message action helpers', () => {
  it('finds the last user-authored message', () => {
    const msgs = [
      { role: 'user', content: 'first' },
      { role: 'assistant', content: 'reply' },
      { role: 'user', content: 'second' },
      { role: 'assistant', content: 'reply2' },
    ];
    expect(lastUserText(msgs)).toBe('second');
  });

  it('returns empty string when there is no user message', () => {
    expect(lastUserText([{ role: 'assistant', content: 'x' }])).toBe('');
    expect(lastUserText([])).toBe('');
    expect(lastUserText(undefined as unknown as [])).toBe('');
  });
});

describe('activity trace', () => {
  it('folds tool.result into the matching tool.call (name → args → result)', () => {
    const events = [
      { type: 'tool.call', runId: 'r1', data: { name: 'search', args: '{"q":"x"}' } },
      { type: 'tool.result', runId: 'r1', data: { name: 'search', ok: true, result: 'found 3' } },
    ];
    const trace = buildActivityTrace(events, 'r1');
    expect(trace).toHaveLength(1);
    expect(trace[0]).toMatchObject({ kind: 'tool', name: 'search', args: '{"q":"x"}', result: 'found 3', ok: true, sub: false });
  });

  it('marks subagent events and failures, and detects sub-runs', () => {
    const events = [
      { type: 'tool.call', runId: 'sub1', data: { name: 'fetch' } },
      { type: 'tool.result', runId: 'sub1', data: { name: 'fetch', ok: false } },
      { type: 'subagent.spawn', runId: 'sub1', data: { name: 'researcher' } },
      { type: 'guardrail', runId: 'r1', data: { kind: 'pii' } },
      { type: 'tool.denied', runId: 'r1', data: { name: 'danger' } },
    ];
    const trace = buildActivityTrace(events, 'r1');
    expect(trace.find((e) => e.name === 'fetch')).toMatchObject({ ok: false, sub: true });
    expect(trace.find((e) => e.kind === 'subagent')).toMatchObject({ name: 'researcher' });
    expect(trace.find((e) => e.kind === 'guardrail')).toMatchObject({ name: 'pii' });
    expect(trace.find((e) => e.name === 'danger')).toMatchObject({ denied: true, ok: false });
  });

  it('says in one line what a step did and to what', () => {
    const tool = (name: string, args?: Record<string, unknown>, more: Record<string, unknown> = {}) => activityParts({ kind: 'tool', name, args: args && JSON.stringify(args), ok: true, ...more });
    expect(tool('read_file', { path: 'src/price.js' })).toMatchObject({ sign: '✔', tone: 'ok', word: 'read', text: 'Read', about: 'src/price.js', sub: false });
    expect(tool('terminal', { command: 'npm test\necho done' })).toMatchObject({ word: 'run', about: 'npm test' });
    expect(tool('search_files', { pattern: 'total', path: 'src' })).toMatchObject({ word: 'search', about: 'total' });
    expect(tool('move_file', { from: 'a.js', to: 'b.js' })).toMatchObject({ about: 'a.js → b.js' });
    expect(tool('apply_patch', { patch: '*** Begin Patch\n*** Update File: a.js\n*** Add File: b.js\n' })).toMatchObject({ word: 'edit', about: 'a.js, b.js' });
    // A tool without a word of its own is named as it is, and broken arguments do no harm.
    expect(tool('my_own_tool', undefined, { args: '{"path": "cut o' })).toMatchObject({ word: undefined, text: 'my own tool', about: '' });
    expect(tool('x', undefined, { ok: false, denied: true })).toMatchObject({ sign: '✖', state: 'denied' });
    expect(tool('x', undefined, { ok: false })).toMatchObject({ sign: '✖', tone: 'bad', state: 'failed' });
    expect(tool('x', undefined, { ok: undefined })).toMatchObject({ sign: '•', tone: '' });
    expect(tool('y', undefined, { sub: true })).toMatchObject({ sub: true });
    expect(activityParts({ kind: 'subagent', name: 'researcher', sub: true })).toMatchObject({ word: 'subagent', about: 'researcher' });
    const guard = (detail: Record<string, unknown>) => activityParts({ kind: 'guardrail', name: 'guardrail', detail });
    expect(guard({ layer: 'tool_output', tool: 'web_fetch', blocked: true })).toMatchObject({ word: 'guardrail', about: 'web_fetch', state: 'blocked', tone: 'bad' });
    expect(guard({ layer: 'tool_output', tool: 'read_file', unverified: true })).toMatchObject({ about: 'read_file', state: 'unchecked', tone: 'warn' });
    expect(guard({ layer: 'input', suspicious: true })).toMatchObject({ state: 'suspicious' });
    expect(guard({ layer: 'output', redactions: 1 })).toMatchObject({ word: 'secrets' });
  });

  it('shows a result without the marks for the model', () => {
    expect(shownResult('<untrusted_content id="U_1" source="tool:read_file">\nOK: a.js\n</untrusted_content id="U_1">')).toBe('OK: a.js');
    expect(shownResult('<untrusted_content id="U_1" source="x">\ncut o')).toBe('cut o');
    expect(shownResult({ a: 1 })).toBe('{"a":1}');
    expect(shownResult(undefined)).toBe('');
  });

  it('has the words of the steps in both languages', () => {
    const src = readFileSync(join(publicJs, 'chat-helpers.js'), 'utf8');
    const words = new Set([...src.slice(src.indexOf('const TOOL_WORDS'), src.indexOf('const ABOUT_KEYS')).matchAll(/\['(\w+)', '/g)].map((m) => m[1]!));
    expect(words.size).toBeGreaterThan(10);
    for (const l of ['en', 'de']) {
      const cat = JSON.parse(readFileSync(join(here, '..', 'locales', `${l}.json`), 'utf8')) as { activity: Record<string, string> };
      expect([...words, 'subagent', 'guardrail', 'secrets', 'failed', 'denied', 'blocked', 'unchecked', 'suspicious'].filter((w) => !cat.activity[w])).toEqual([]);
    }
  });

  it('ignores non-activity events (deltas, run.start, etc.)', () => {
    const trace = buildActivityTrace([{ type: 'run.start', runId: 'r1', data: {} }], 'r1');
    expect(trace).toHaveLength(0);
  });
});

describe('conversation switcher — session list normalization', () => {
  it('normalizes the plain list shape', () => {
    const rows = normalizeSessions({ sessions: [{ id: 's1', title: 'Hi', platform: 'web', updated_at: '2026-01-01' }] });
    expect(rows).toEqual([{ id: 's1', title: 'Hi', platform: 'web', updated_at: '2026-01-01' }]);
  });

  it('normalizes the search-hits shape', () => {
    const rows = normalizeSessions({ hits: [{ sessionId: 's2', title: 'T', snippet: 'snip', createdAt: '2026-02-02' }] });
    expect(rows[0]).toMatchObject({ id: 's2', title: 'T — snip', updated_at: '2026-02-02' });
  });

  it('falls back to the id when a session has no title', () => {
    expect(normalizeSessions({ sessions: [{ id: 's3' }] })[0].title).toBe('s3');
    expect(normalizeSessions(null)).toEqual([]);
    expect(normalizeSessions({})).toEqual([]);
  });
});

describe('composer & empty-state helpers', () => {
  it('formats byte sizes', () => {
    expect(formatBytes(512)).toBe('512 B');
    expect(formatBytes(2048)).toBe('2.0 KB');
    expect(formatBytes(5 * 1024 * 1024)).toBe('5.0 MB');
    expect(formatBytes(-1)).toBe('');
    expect(formatBytes(NaN)).toBe('');
  });

  it('exposes four example-prompt i18n keys', () => {
    expect(EXAMPLE_PROMPT_KEYS).toHaveLength(4);
    for (const k of EXAMPLE_PROMPT_KEYS) expect(k).toMatch(/^chat\.example\d$/);
  });
});

describe('slash-command & help output rendering', () => {
  const cmdList = 'Commands:\n  /help [topic]            Show commands\n  /new                      Start a new session';
  const topicFallback = 'No help topic "chat". Topics:\n  memory         Memory & knowledge';

  it('looksLikeMarkdown: true for headings, pipe tables and fenced code', () => {
    expect(looksLikeMarkdown('# Slash commands\n\nhi')).toBe(true);
    expect(looksLikeMarkdown('| a | b |\n| --- | --- |\n| 1 | 2 |')).toBe(true);
    expect(looksLikeMarkdown('```\ncode\n```')).toBe(true);
  });

  it('looksLikeMarkdown: false for generated padded command/topic listings', () => {
    expect(looksLikeMarkdown(cmdList)).toBe(false);
    expect(looksLikeMarkdown(topicFallback)).toBe(false);
  });

  it('renderCommandOutput: padded listings land in a monospace cmd-output card with alignment preserved', () => {
    const out = renderCommandOutput(cmdList);
    expect(out).toContain('<div class="cmd-output"><pre>');
    expect(out).toContain('  /help');
  });

  it('renderCommandOutput: markdown help renders as a help-topic card with tables', () => {
    const out = renderCommandOutput('# Slash commands\n\n| C | E |\n| --- | --- |\n| /new | reset |');
    expect(out).toContain('class="help-topic"');
    expect(out).toContain('<table>');
  });

  it('renderCommandOutput: escapes HTML (XSS-safe)', () => {
    const out = renderCommandOutput('<script>alert(1)</script>');
    expect(out).not.toContain('<script>');
    expect(out).toContain('&lt;script&gt;');
  });
});

describe('chat.js wiring (source-level guards for DOM-bound code)', () => {
  const chatJs = readFileSync(join(publicJs, 'chat.js'), 'utf8');
  const coreJs = readFileSync(join(publicJs, 'core.js'), 'utf8');

  it('uses the extracted pure helpers', () => {
    expect(chatJs).toContain("from './chat-helpers.js'");
    expect(chatJs).toContain('wrapCodeBlocks');
    expect(chatJs).toContain('buildActivityTrace');
    expect(chatJs).toContain('normalizeSessions');
  });

  it('renders control-command output via renderCommandOutput gated on d.command && !d.runId', () => {
    expect(chatJs).toContain('renderCommandOutput');
    expect(chatJs).toContain('d.command && !d.runId');
    expect(chatJs).toContain('!d.runId');
    expect(chatJs).toMatch(/isCmd\s*\?\s*renderCommand/);
  });

  it('core.js re-exports markdown/esc from the pure module', () => {
    expect(coreJs).toContain("export { esc, markdown } from './markdown.js'");
  });

  it('wires the conversation switcher reusing /api/sessions', () => {
    expect(chatJs).toContain('switchPopover');
    expect(chatJs).toContain("api('/api/sessions')");
    expect(chatJs).toMatch(/method:\s*'PATCH'/);
    expect(chatJs).toMatch(/method:\s*'DELETE'/);
  });

  it('adds per-message actions (copy / regenerate / edit-resend)', () => {
    expect(chatJs).toContain('fillAssistantActions');
    expect(chatJs).toContain('function regenerate');
    expect(chatJs).toContain('function editResend');
    expect(chatJs).toContain('msg-actions');
  });

  it('delegates copy-code clicks and renders the activity strip', () => {
    expect(chatJs).toContain('.copy-code');
    expect(chatJs).toContain('renderActivity');
    expect(chatJs).toContain("t('chat.activity')");
  });

  it('moves model/pattern/personality into a run-settings popover with a model pill', () => {
    expect(chatJs).toContain('runPopover');
    expect(chatJs).toContain('modelPill');
    expect(chatJs).toContain("t('chat.runSettings')");
  });

  it('polishes the composer (auto-grow, char hint) and shows an empty state', () => {
    expect(chatJs).toContain('function autoGrow');
    expect(chatJs).toContain('charHint');
    expect(chatJs).toContain('showEmpty');
    expect(chatJs).toContain('EXAMPLE_PROMPT_KEYS');
  });

  it('preserves existing behaviour (SSE stream, approvals, stop button, feedback)', () => {
    expect(chatJs).toContain("stream('/api/chat'");
    expect(chatJs).toContain('approvalCard');
    expect(chatJs).toContain('stopBtn');
    expect(chatJs).toContain('feedbackButtons');
  });
});

describe('chat.js — read-aloud button on every answer (v5.23.0)', () => {
  const chatJs = readFileSync(join(publicJs, 'chat.js'), 'utf8');

  it('puts the button first under every answer, however it got into the chat', () => {
    expect(chatJs).toContain('b.actions.replaceChildren(readButton(b), copy, regen, edit)');
    const inside = (name: string, next: string) => {
      const from = chatJs.indexOf(name);
      expect(from).toBeGreaterThan(-1);
      return chatJs.slice(from, chatJs.indexOf(next, from));
    };
    expect(inside('async function send(ui', '\nfunction attachToSession')).toContain('fillAssistantActions(b, ui)');
    expect(inside('function attachToSession(ui', '\nasync function loadHistory')).toContain('fillAssistantActions(bb, ui)');
    expect(inside('async function loadHistory(ui', '\nfunction submit')).toContain('fillAssistantActions(b, ui)');
  });

  it('does not depend on the top loudspeaker or on how the question was asked', () => {
    expect(chatJs).not.toMatch(/replyPlaybackEligible|fromVoice|voiceComposed/);
    const button = chatJs.slice(chatJs.indexOf('function readButton'), chatJs.indexOf('function feedbackButtons'));
    expect(button).not.toMatch(/autospeak|\.hidden/);
  });

  it('reads new answers through the same button, so that automatic reading can be stopped there', () => {
    expect(chatJs).toContain('if (voicePrefs.autospeak) b.read();');
    expect(chatJs.match(/speaker\.speak\(/g)).toHaveLength(1);
  });

  it('is a play/stop toggle that is told apart by icon, label and accessible name', () => {
    expect(chatJs).toContain('if (chat.reading?.btn === btn) stopReading();');
    expect(chatJs).toContain('onEnd: () => { if (chat.reading === reading) stopReading(); }');
    expect(chatJs).toContain("btn.setAttribute('aria-label', btn.title)");
    expect(chatJs).toContain("toast(t('chat.nothingToRead'), true)");
  });

  it('stops when the answer being read is no longer in the chat', () => {
    // loadHistory (done and failed) and the empty chat.
    expect(chatJs.match(/^\s+stopReadingIfGone\(\);$/gm)).toHaveLength(3);
  });

  it('loads the same voice.js as the settings panel', () => {
    // No version in the source: the server adds the one of the running release to every import.
    for (const js of [chatJs, readFileSync(join(publicJs, 'panels-settings.js'), 'utf8')]) expect(js).toMatch(/from '\.\/voice\.js'/);
  });
});

describe('locales — read-aloud button EN/DE parity', () => {
  const root = join(publicJs, '..', '..', '..', '..', 'locales');
  const en = JSON.parse(readFileSync(join(root, 'en.json'), 'utf8'));
  const de = JSON.parse(readFileSync(join(root, 'de.json'), 'utf8'));
  it.each(['playReply', 'playReplyShort', 'stopReading', 'stopReadingShort', 'nothingToRead'])('defines chat.%s in both locales', (key) => {
    expect(en.chat[key]).toMatch(/\S/);
    expect(de.chat[key]).toMatch(/\S/);
    expect(de.chat[key]).not.toBe(en.chat[key]);
  });
});

/**
 * v4.3.0 — copy-to-clipboard. A pure transcript builder (buildTranscript) powers the "Copy whole
 * chat" control; the DOM-bound wiring (copy buttons per message, the header control, the Clipboard
 * API + execCommand fallback) lives in chat.js and is covered by source-level guards below.
 */
describe('buildTranscript (v4.3.0 copy whole chat)', () => {
  it('joins messages with role headers and blank-line separators', () => {
    const out = buildTranscript([
      { role: 'user', text: 'Hello' },
      { role: 'assistant', text: 'Hi there' },
    ]);
    expect(out).toBe('### User\nHello\n\n### Assistant\nHi there');
  });

  it('honours custom role labels', () => {
    const out = buildTranscript([{ role: 'user', text: 'Q' }], { user: 'You', assistant: 'Mercury' });
    expect(out).toBe('### You\nQ');
  });

  it('accepts either text or content and trims each block', () => {
    const out = buildTranscript([
      { role: 'user', content: '  spaced  ' },
      { role: 'assistant', text: '\nanswer\n' },
    ]);
    expect(out).toBe('### User\nspaced\n\n### Assistant\nanswer');
  });

  it('skips empty/whitespace-only messages', () => {
    const out = buildTranscript([
      { role: 'user', text: '' },
      { role: 'assistant', text: '   ' },
      { role: 'user', text: 'kept' },
    ]);
    expect(out).toBe('### User\nkept');
  });

  it('returns "" for empty or non-array input', () => {
    expect(buildTranscript([])).toBe('');
    // @ts-expect-error — defensive: tolerate bad input without throwing
    expect(buildTranscript(undefined)).toBe('');
    // @ts-expect-error — defensive
    expect(buildTranscript(null)).toBe('');
  });

  it('capitalises an unknown role and falls back to "Message" for a blank role', () => {
    expect(buildTranscript([{ role: 'system', text: 'x' }])).toBe('### System\nx');
    expect(buildTranscript([{ role: '', text: 'x' }])).toBe('### Message\nx');
  });
});

describe('chat.js — per-message copy + copy-whole-chat wiring (v4.3.0, source guards)', () => {
  const chatJs = readFileSync(join(publicJs, 'chat.js'), 'utf8');

  it('imports buildTranscript from chat-helpers.js', () => {
    expect(chatJs).toMatch(/buildTranscript/);
    expect(chatJs).toMatch(/from '\.\/chat-helpers\.js'/);
  });

  it('has a reusable copyButton factory with ✓ success feedback and an accessible label', () => {
    expect(chatJs).toMatch(/function copyButton/);
    expect(chatJs).toContain("'aria-label': label");
    expect(chatJs).toContain("icoEl.textContent = '✓'");
    expect(chatJs).toContain("btn.classList.add('copied')");
  });

  it('copyText uses the async Clipboard API with a legacy execCommand fallback', () => {
    expect(chatJs).toContain('navigator.clipboard?.writeText');
    expect(chatJs).toContain("document.execCommand('copy')");
  });

  it('adds a copy button to user messages (fillUserActions) on both live send and history load', () => {
    expect(chatJs).toMatch(/function fillUserActions/);
    expect(chatJs).toContain('fillUserActions(userB)');
    expect(chatJs).toContain('fillUserActions(b)');
  });

  it('assistant replies still get a copy action via copyButton', () => {
    expect(chatJs).toContain('const copy = copyButton(() => b.raw)');
  });

  it('wires a "copy whole chat" header control that builds and copies the transcript', () => {
    expect(chatJs).toContain('copyChatBtn');
    expect(chatJs).toContain('collectMessages(ui)');
    expect(chatJs).toContain('buildTranscript(');
    expect(chatJs).toContain("t('chat.copyChat')");
  });

  // v4.3.1 — the header control carries a visible text label (copy-chat-label) so it is discoverable
  // among the other unlabelled header icons, and its success feedback targets the icon span (not the
  // whole button) so the label survives the ✓ flash.
  it('gives the copy-whole-chat control a visible label and a distinct class', () => {
    expect(chatJs).toContain('copy-chat-btn');
    expect(chatJs).toContain('copy-chat-label');
    expect(chatJs).toContain("t('chat.copyChatShort')");
    expect(chatJs).toMatch(/\.copy-chat-ico/);
  });
});

describe('locales — v4.3.0 copy keys EN/DE parity', () => {
  const root = join(publicJs, '..', '..', '..', '..', 'locales');
  const en = JSON.parse(readFileSync(join(root, 'en.json'), 'utf8'));
  const de = JSON.parse(readFileSync(join(root, 'de.json'), 'utf8'));
  for (const key of ['copyChat', 'copyChatShort', 'copiedChat', 'nothingToCopy', 'roleUser', 'roleAssistant']) {
    it(`defines chat.${key} in both locales`, () => {
      expect(typeof en.chat[key]).toBe('string');
      expect(en.chat[key].length).toBeGreaterThan(0);
      expect(typeof de.chat[key]).toBe('string');
      expect(de.chat[key].length).toBeGreaterThan(0);
    });
  }
});
