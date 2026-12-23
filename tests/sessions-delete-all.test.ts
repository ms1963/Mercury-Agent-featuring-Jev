/**
 * v5.22.0: "Delete all" in the Sessions panel. The route deletes what the panel lists (own sessions, or
 * everyone's for an admin) including the search index, stops turns first, and the page sends nothing
 * unless the user approves.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createServer } from '@mercury/server';
import { makeMercury } from './helpers.js';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const PW = 'correct-horse-battery';

describe('DELETE /api/sessions', () => {
  let ctx: Awaited<ReturnType<typeof makeMercury>>;
  let app: FastifyInstance;
  const token: Record<string, string> = {};
  const id: Record<string, string> = {};
  const call = async (method: 'GET' | 'POST' | 'DELETE', url: string, who?: string, payload?: unknown) => {
    const r = await app.inject({ method, url, headers: who ? { authorization: `Bearer ${token[who]}` } : {}, payload: payload as never });
    return { code: r.statusCode, body: r.json() };
  };
  const chat = async (who: string, message: string, sessionId?: string) => (await call('POST', '/api/chat', who, { message, sessionId })).body as { sessionId: string; queued?: unknown; run?: unknown };
  const count = (sql: string, ...p: string[]) => ctx.m.db.get<{ n: number }>(sql, ...p)!.n;

  beforeAll(async () => {
    ctx = await makeMercury();
    app = await createServer(ctx.m);
    for (const who of ['root', 'eve', 'bob']) {
      const r = (await call('POST', '/api/auth/register', undefined, { username: who, password: PW })).body;
      id[who] = r.user.id;
      token[who] = r.token ?? (await call('POST', '/api/auth/login', undefined, { username: who, password: PW })).body.token;
    }
  });
  beforeEach(() => { ctx.m.db.run('DELETE FROM messages_fts'); ctx.m.db.run('DELETE FROM sessions'); });
  afterAll(async () => { await app.close(); await ctx.close(); });

  it('needs a signed-in user and an explicit confirm=all', async () => {
    await chat('eve', 'keep me');
    expect((await call('DELETE', '/api/sessions?confirm=all')).code).toBe(401);
    expect((await call('DELETE', '/api/sessions', 'eve')).code).toBe(400);
    expect((await call('DELETE', '/api/sessions?confirm=yes', 'eve')).code).toBe(400);
    expect(count('SELECT COUNT(*) AS n FROM sessions')).toBe(1);
  });

  it('deletes only the caller’s sessions for a normal user, with their messages and search text', async () => {
    await chat('eve', 'eve zebra one');
    await chat('eve', 'eve zebra two');
    const gone = (await chat('eve', 'eve zebra deleted earlier')).sessionId;
    await chat('bob', 'bob zebra');
    await call('DELETE', `/api/sessions/${gone}`, 'eve');
    const runs = count('SELECT COUNT(*) AS n FROM runs');
    expect((await call('GET', '/api/sessions', 'eve')).body).toMatchObject({ total: 2, own: 2 });

    expect(await call('DELETE', '/api/sessions?confirm=all', 'eve')).toEqual({ code: 200, body: { deleted: 2, stopped: 0, cancelled: 0 } });

    expect((await call('GET', '/api/sessions', 'eve')).body).toMatchObject({ sessions: [], total: 0 });
    expect(count('SELECT COUNT(*) AS n FROM messages WHERE user_id = ?', id.eve)).toBe(0);
    expect(count('SELECT COUNT(*) AS n FROM messages_fts WHERE user_id = ?', id.eve)).toBe(0);
    expect((await call('GET', '/api/sessions', 'bob')).body).toMatchObject({ total: 1 });
    expect((await call('GET', '/api/sessions?q=zebra', 'bob')).body.hits.length).toBeGreaterThan(0);
    expect(count('SELECT COUNT(*) AS n FROM runs')).toBe(runs); // the run history is kept
  });

  it('deletes everyone’s sessions for an admin, more than the list shows, and writes an audit entry', async () => {
    await chat('root', 'mine');
    await chat('bob', 'his');
    for (let i = 0; i < 210; i++) ctx.m.memory.episodic.createSession(id.eve, { title: `s${i}` });
    const list = (await call('GET', '/api/sessions', 'root')).body;
    expect(list).toMatchObject({ total: 212, own: 1 });
    expect(list.sessions).toHaveLength(200);

    expect((await call('DELETE', '/api/sessions?confirm=all', 'root')).body).toMatchObject({ deleted: 212 });
    expect(count('SELECT COUNT(*) AS n FROM sessions')).toBe(0);
    expect(count('SELECT COUNT(*) AS n FROM messages')).toBe(0);
    expect(count('SELECT COUNT(*) AS n FROM messages_fts')).toBe(0);
    const entry = ctx.m.db.get<{ actor: string; details: string }>("SELECT actor, details FROM audit WHERE action = 'sessions.delete_all' ORDER BY seq DESC LIMIT 1")!;
    expect(entry.actor).toBe(id.root);
    expect(JSON.parse(entry.details)).toMatchObject({ deleted: 212 });
  });

  it('stops a running turn, drops the waiting one, and the deleted session does not come back', async () => {
    let started!: () => void;
    const running = new Promise<void>((r) => { started = r; });
    ctx.m.tools.register({
      name: 'wait_for_stop', description: 'waits until the run is stopped', toolset: 'core', risk: 'safe', parameters: { type: 'object', properties: {} },
      execute: (_a, c) => new Promise((resolve) => { c.signal!.addEventListener('abort', () => resolve({ content: 'stopped' })); started(); }),
    });
    const sid = (await chat('eve', 'first')).sessionId;
    const turn = chat('eve', 'call:wait_for_stop {}', sid);
    await running;
    expect((await chat('eve', 'and then this', sid)).queued).toBeTruthy();

    expect((await call('DELETE', '/api/sessions?confirm=all', 'eve')).body).toEqual({ deleted: 1, stopped: 1, cancelled: 1 });
    await turn;

    expect(ctx.m.agent.activeRuns()).toEqual([]);
    expect(ctx.m.queue.isBusy(sid)).toBe(false);
    expect(ctx.m.db.get<{ status: string }>('SELECT status FROM runs WHERE session_id = ? ORDER BY started_at DESC LIMIT 1', sid)!.status).toBe('stopped');
    expect(count('SELECT COUNT(*) AS n FROM sessions')).toBe(0);
    expect(count('SELECT COUNT(*) AS n FROM messages_fts')).toBe(0);
    expect((await chat('eve', 'a new start')).sessionId).not.toBe(sid);
  });
});

/** The DOM features the Sessions panel and the dialog use. */
class El {
  children: Array<El | string> = [];
  handlers: Record<string, (e?: unknown) => unknown> = {};
  attrs: Record<string, string> = {};
  className = ''; value = ''; disabled = false; style = {}; offsetParent = {}; parent: El | null = null;
  classList = { add: () => undefined, remove: () => undefined };
  constructor(public tag: string) {}
  addEventListener(n: string, f: () => unknown) { this.handlers[n] = f; }
  setAttribute(k: string, v: string) { this.attrs[k] = v; }
  append(...c: Array<El | string>) { for (const x of c) { if (x instanceof El) x.parent = this; this.children.push(x); } }
  replaceChildren(...c: Array<El | string>) { this.children = []; this.append(...c); }
  remove() { if (this.parent) this.parent.children = this.parent.children.filter((c) => c !== this); }
  focus() { /* focus is not looked at */ }
  all(): El[] { return this.children.flatMap((c) => (c instanceof El ? [c, ...c.all()] : [])); }
  querySelectorAll() { return this.all().filter((e) => e.tag === 'button'); }
  text(): string { return this.children.map((c) => (c instanceof El ? c.text() : c)).join(''); }
  button(label: string) { return this.all().find((e) => e.tag === 'button' && e.text() === label); }
}

describe('Sessions panel: Delete all', () => {
  const saved: Record<string, unknown> = {};
  const g = globalThis as unknown as Record<string, unknown>;
  const locale = (l: string) => JSON.parse(readFileSync(join(root, 'locales', `${l}.json`), 'utf8'));
  let store: Record<string, string> = {};
  let sent: string[] = [];
  let server = { total: 0, own: 0 };
  let keys: Array<(e: unknown) => void> = [];
  let body = new El('body');
  let toastEl = new El('div');
  let core: { state: { catalog: unknown } };
  let panel: { renderSessions(view: El, go: () => void): Promise<void> };

  beforeAll(async () => {
    const stubs: Record<string, unknown> = {
      Node: El,
      window: { addEventListener: () => undefined, matchMedia: () => ({ matches: false, addEventListener: () => undefined }) },
      localStorage: { getItem: (k: string) => store[k] ?? null, setItem: (k: string, v: string) => { store[k] = v; }, removeItem: (k: string) => { delete store[k]; } },
      document: {
        createElement: (tag: string) => new El(tag),
        getElementById: () => toastEl,
        addEventListener: (_n: string, f: (e: unknown) => void) => { keys.push(f); },
        removeEventListener: (_n: string, f: unknown) => { keys = keys.filter((k) => k !== f); },
        get body() { return body; },
        activeElement: null,
      },
      fetch: async (path: string, o: { method: string }) => {
        sent.push(`${o.method} ${path}`);
        let data: unknown = {};
        if (path === '/api/sessions') data = { sessions: Array.from({ length: Math.min(server.total, 200) }, (_, i) => ({ id: `ses_${i}`, title: `Chat ${i}` })), running: [], ...server };
        if (o.method === 'DELETE') { data = { deleted: server.total }; server = { total: 0, own: 0 }; }
        return { ok: path !== '/api/workspace', status: 200, statusText: '', headers: { get: () => 'application/json' }, json: async () => data, text: async () => JSON.stringify(data) };
      },
    };
    for (const [k, v] of Object.entries(stubs)) { saved[k] = g[k]; g[k] = v; }
    core = await import('../packages/server/public/js/core.js') as never;
    panel = await import('../packages/server/public/js/panels-work.js') as never;
  });
  afterAll(() => { for (const [k, v] of Object.entries(saved)) { if (v === undefined) delete g[k]; else g[k] = v; } });

  const tick = () => new Promise((r) => setTimeout(r, 0));
  const open = async (total: number, own = total, lang = 'en') => {
    core.state.catalog = locale(lang);
    server = { total, own };
    store = { 'mercury.session': 'ses_0' };
    sent = []; body = new El('body'); toastEl = new El('div'); keys = [];
    const view = new El('div');
    await panel.renderSessions(view, () => undefined);
    return view;
  };
  const deletes = () => sent.filter((s) => s.startsWith('DELETE'));

  it.each([['en', 'Delete all', 'Cancel'], ['de', 'Alle löschen', 'Abbrechen']])('asks first and deletes only when approved (%s)', async (lang, label, cancel) => {
    const view = await open(45, 8, lang);
    const no: Array<() => unknown> = [
      () => body.button(cancel)!.handlers.click(),
      () => keys.at(-1)!({ key: 'Escape', preventDefault: () => undefined }),
      () => { const back = body.children[0] as El; back.handlers.mousedown({ target: back }); },
    ];
    for (const refuse of no) {
      const done = view.button(label)!.handlers.click();
      await tick();
      expect(body.text()).toContain('45');
      expect(body.text()).toContain('37'); // sessions of other users
      expect(deletes()).toEqual([]);
      refuse();
      await done;
      expect(body.children).toEqual([]);
      expect(deletes()).toEqual([]);
      expect(store['mercury.session']).toBe('ses_0');
    }

    const done = view.button(label)!.handlers.click();
    await tick();
    body.button(label)!.handlers.click();
    await done;
    expect(deletes()).toEqual(['DELETE /api/sessions?confirm=all']);
    expect(store['mercury.session']).toBeUndefined();
    expect(view.button(label)!.disabled).toBe(true);
    expect(view.text()).not.toContain('Chat 0');
    expect(toastEl.text()).toContain('45');
  });

  it('names no other users when there are none, and is disabled on an empty list', async () => {
    const view = await open(2);
    void view.button('Delete all')!.handlers.click();
    await tick();
    expect(body.text()).toContain('all your sessions');
    expect(body.text()).not.toMatch(/other users|\{[no]\}/);
    expect((await open(0)).button('Delete all')!.disabled).toBe(true);
  });
});
