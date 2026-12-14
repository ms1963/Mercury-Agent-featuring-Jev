/**
 * v5.3.3 — Web UI data-loss regression guards. The user reported the chat panel "swallowing"
 * prompts/answers and even losing a session. The DB was verified healthy; the loss was client-side
 * (the SPA dropping its active-session pointer/view on transient errors, re-pointing it from a stale
 * stream, and never surfacing queued-turn answers) plus blank intermediate tool-step bubbles.
 * These guards assert the six fixes directly against the source text so they can't silently regress.
 */
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, '..');
const pub = join(root, 'packages', 'server', 'public');
const readJs = (f: string) => readFileSync(join(pub, 'js', f), 'utf8');
const core = readJs('core.js');
const chat = readJs('chat.js');
const serverCore = readFileSync(join(root, 'packages', 'server', 'src', 'routes', 'core.ts'), 'utf8');

describe('A — api() attaches HTTP status to thrown errors (core.js)', () => {
  it('sets error.status from res.status before throwing', () => {
    // Callers (loadHistory) must be able to tell a real 404 from a transient failure.
    // The !res.ok branch must build an Error, stamp its .status, and throw that error.
    expect(core).toMatch(/if \(!res\.ok\)/);
    expect(core).toMatch(/\.status\s*=\s*res\.status/);
    expect(core).toMatch(/throw\s+e\b/);
  });
});

describe('B — loadHistory only clears the pointer on 404 and skips empty assistant bubbles (chat.js)', () => {
  it('wraps the history fetch in try/catch and clears the session only on a 404', () => {
    const fn = chat.match(/async function loadHistory\(ui\)\s*\{[\s\S]*?\n\}/);
    expect(fn).not.toBeNull();
    const body = fn?.[0] ?? '';
    expect(body).toMatch(/try\s*\{/);
    expect(body).toMatch(/err\.status\s*===\s*404/);
    // The transient branch must NOT clear the session; it shows a toast and returns.
    expect(body).toMatch(/historyLoadFailed/);
  });
  it('continues past empty assistant messages instead of rendering a blank bubble', () => {
    const fn = chat.match(/async function loadHistory\(ui\)\s*\{[\s\S]*?\n\}/);
    const body = fn?.[0] ?? '';
    expect(body).toMatch(/role === 'assistant'[\s\S]*?continue/);
  });
});

describe('C — session pointer is persisted on run.start (chat.js)', () => {
  it('persists the session via the guarded setter on the first run.start event', () => {
    const runStart = chat.match(/d\.type === 'run\.start' && !rootRun\)\s*\{[\s\S]*?\}/);
    expect(runStart).not.toBeNull();
    expect(runStart?.[0]).toMatch(/setSessionIfCurrent\(d\.sessionId\)/);
  });
});

describe('D — stale-stream turn-token guard (chat.js)', () => {
  it('declares a monotonic turnSeq on chat state', () => {
    expect(chat).toMatch(/turnSeq:\s*0/);
  });
  it('bumps the token at the start of send() and in user-initiated switch/new handlers', () => {
    expect(chat).toMatch(/chat\.turnSeq\s*\+=\s*1/); // present in send(), loadSessionInto, newBtn
    // At least three bump sites (send, switch, new).
    expect((chat.match(/chat\.turnSeq\s*\+=\s*1/g) || []).length).toBeGreaterThanOrEqual(3);
  });
  it('routes stream-originated setSession through the guarded setter', () => {
    expect(chat).toMatch(/const setSessionIfCurrent = \(id\) =>/);
    expect(chat).toMatch(/chat\.turnSeq === myTurn/);
    // The done handler must use the guarded setter, not a raw setSession(d.sessionId).
    const done = chat.match(/type === 'done'\)\s*\{[\s\S]*?setSessionIfCurrent\(d\.sessionId\)/);
    expect(done).not.toBeNull();
  });
});

describe('E — queued-turn answers are surfaced via a capped poll (chat.js)', () => {
  it('renders a queued notice and polls the queue endpoint with a hard attempt cap', () => {
    const fn = chat.match(/async function surfaceQueued\([\s\S]*?\n\}/);
    expect(fn).not.toBeNull();
    const body = fn?.[0] ?? '';
    expect(body).toMatch(/queuedNotice/);
    expect(body).toMatch(/\/api\/queue\?sessionId=/);
    expect(body).toMatch(/MAX_ATTEMPTS/);
    // Must be turn-token guarded so it stops when the user moves on, and reload history when done.
    expect(body).toMatch(/chat\.turnSeq !== myTurn/);
    expect(body).toMatch(/loadHistory\(ui\)/);
  });
});

describe('F — server history route excludes empty assistant content (routes/core.ts)', () => {
  it('filters the message query to user rows and non-empty assistant rows', () => {
    expect(serverCore).toMatch(/role = 'assistant' AND TRIM\(content\) <> ''/);
    expect(serverCore).toMatch(/ORDER BY seq/);
  });
});

describe('G — v5.3.4 cross-module/cross-tab session sync (chat.js / panels-work.js)', () => {
  // The Sessions-panel "Continue" button imports openSession from the UNVERSIONED ./chat.js, while the
  // chat panel renders in the VERSIONED ./chat.js?v=<ver> instance — two module instances, two separate
  // in-memory `chat.sessionId`s. "Continue" therefore always reopened the same stale chat and freshly
  // selected sessions looked empty. renderChat must re-read the pointer from localStorage (the shared
  // source of truth) before loading history so whichever instance/tab wrote it wins.
  it('renderChat re-reads chat.sessionId from localStorage immediately before loadHistory', () => {
    // The re-sync line must be directly followed by the history load, so the rendered session always
    // reflects whatever openSession (any instance/tab) last persisted.
    expect(chat).toMatch(
      /chat\.sessionId\s*=\s*localStorage\.getItem\('mercury\.session'\)[^\n]*\n\s*await loadHistory\(ui\)/,
    );
  });
  it('openSession still persists the pointer to localStorage (the cross-instance channel)', () => {
    // setSession writes localStorage; openSession delegates to it. This is what makes the re-sync work.
    expect(chat).toMatch(/function setSession\(id\)\s*\{[\s\S]*?localStorage\.setItem\('mercury\.session', id\)/);
    expect(chat).toMatch(/export const openSession = \(id\) => setSession\(id\)/);
  });
});
