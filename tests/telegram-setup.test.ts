/**
 * v5.21.0: the Telegram card in Integrations. Enter a bot token, check it, switch the bot on without a
 * restart and link your own account, against a stand-in for the Telegram Bot API that behaves like the
 * real one: tokens are known or not, updates are handed out once, and a second reader gets a conflict.
 */
import { existsSync, mkdtempSync, readFileSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import type { HttpRequestInit, HttpResponse, HttpTransport, InboundMessage } from '@mercury/gateway';
import { createServer } from '@mercury/server';
import { TelegramAdapter } from '../packages/gateway/src/adapters/telegram.js';
import { makeMercury } from './helpers.js';

const FIRST = `100200300:${'Ab3_'.repeat(9)}`;
const SECOND = `400500600:${'Cd5-'.repeat(9)}`;
const UNKNOWN = `700800900:${'Ef7x'.repeat(9)}`;

const pause = (ms: number) => new Promise((r) => setTimeout(r, ms));
async function until<T>(what: string, get: () => T | Promise<T>, ms = 15_000): Promise<NonNullable<T>> {
  const end = Date.now() + ms;
  for (;;) {
    const v = await get();
    if (v) return v as NonNullable<T>;
    if (Date.now() > end) throw new Error(`timed out waiting for ${what}`);
    await pause(20);
  }
}

class FakeTelegram implements HttpTransport {
  bots = new Map([[FIRST, 'first_bot'], [SECOND, 'second_bot']]);
  webhook = '';
  conflict = false;
  down = false;
  calls: Array<{ token: string; method: string }> = [];
  sent: Array<{ chat_id: string | number; text: string }> = [];
  private updates: unknown[] = [];
  private id = 1;

  write(text: string, from = 77, name = 'Ada'): void {
    this.updates.push({ update_id: this.id, message: { message_id: this.id++, from: { id: from, first_name: name, username: name.toLowerCase() }, chat: { id: from, type: 'private' }, date: 1, text } });
  }
  count = (method: string, token?: string) => this.calls.filter((c) => c.method === method && (!token || c.token === token)).length;

  async request(url: string, init: HttpRequestInit = {}): Promise<HttpResponse> {
    if (this.down) throw Object.assign(new TypeError(`fetch failed for ${url}`), { cause: { code: 'ECONNREFUSED' } });
    const [, token = '', method = ''] = /^https:\/\/api\.telegram\.org\/bot([^/]+)\/(\w+)/.exec(url) ?? [];
    this.calls.push({ token, method });
    const answer = (status: number, data: unknown): HttpResponse => {
      const text = JSON.stringify(data);
      return { status, ok: status < 300, headers: {}, text: async () => text, json: async <T>() => JSON.parse(text) as T, buffer: async () => Buffer.from(text) };
    };
    const ok = (result: unknown) => answer(200, { ok: true, result });
    const no = (status: number, description: string) => answer(status, { ok: false, error_code: status, description });
    const bot = this.bots.get(token);
    if (!bot) return no(401, 'Unauthorized');
    if (method === 'getMe') return ok({ id: Number(token.split(':')[0]), is_bot: true, first_name: bot, username: bot });
    if (method === 'getWebhookInfo') return ok({ url: this.webhook });
    if (method === 'deleteWebhook') return (this.webhook = '', ok(true));
    if (method === 'getUpdates') {
      if (this.conflict) return no(409, 'Conflict: terminated by other getUpdates request');
      if (this.webhook) return no(409, "Conflict: can't use getUpdates method while webhook is active");
      for (let i = 0; i < 5 && !this.updates.length && !init.signal?.aborted; i++) await pause(10);
      return ok(this.updates.splice(0));
    }
    if (method === 'sendMessage') this.sent.push(JSON.parse(String(init.body)) as { chat_id: string; text: string });
    return ok({ message_id: 1 });
  }
}

const tg = new FakeTelegram();
let ctx: Awaited<ReturnType<typeof makeMercury>>;
let app: FastifyInstance;
let admin = '';
let user = '';
let home = '';
const answers: string[] = [];
const saved: Record<string, string | undefined> = {};
const config = () => (existsSync(join(home, 'config.yaml')) ? readFileSync(join(home, 'config.yaml'), 'utf8') : '');

async function call(method: 'GET' | 'POST' | 'DELETE', url: string, payload?: unknown, as = admin) {
  const res = await app.inject({ method, url, headers: as ? { authorization: `Bearer ${as}` } : {}, payload: payload as never });
  answers.push(res.body);
  return res;
}
const status = async () => (await call('GET', '/api/gateway/telegram')).json();
const save = async (body: unknown) => (await call('POST', '/api/gateway/telegram', body)).json();
const check = async (body: unknown) => (await call('POST', '/api/gateway/telegram/test', body)).json();

beforeAll(async () => {
  for (const k of ['MERCURY_HOME', 'TELEGRAM_BOT_TOKEN']) {
    saved[k] = process.env[k];
    delete process.env[k];
  }
  home = mkdtempSync(join(process.env.TMPDIR ?? tmpdir(), 'mercury-home-'));
  process.env.MERCURY_HOME = home;
  ctx = await makeMercury({ server: { rateLimit: { max: 100_000 } }, llm: { defaultModel: 'mock/mock' } }, { transport: tg });
  app = await createServer(ctx.m);
  const register = async (username: string) => (await app.inject({ method: 'POST', url: '/api/auth/register', payload: { username, password: 'Str0ng-pass-1' } })).json().token as string;
  admin = await register('root');
  user = await register('eve');
});
afterAll(async () => {
  await app?.close();
  await ctx?.close();
  rmSync(home, { recursive: true, force: true });
  for (const [k, v] of Object.entries(saved)) if (v === undefined) delete process.env[k]; else process.env[k] = v;
});

describe('before anything is set up', () => {
  it('says that nothing is there', async () => {
    expect(await status()).toMatchObject({ name: 'telegram', configured: false, enabled: false, token: 'none', status: { connected: false }, pending: [], linked: [] });
  });

  it('is for administrators only', async () => {
    for (const [method, url] of [['GET', ''], ['POST', '/test'], ['POST', ''], ['DELETE', '']] as const) {
      expect((await call(method, `/api/gateway/telegram${url}`, method === 'POST' ? { token: FIRST } : undefined, user)).statusCode).toBe(403);
      expect((await call(method, `/api/gateway/telegram${url}`, method === 'POST' ? { token: FIRST } : undefined, '')).statusCode).toBe(401);
    }
    expect(tg.calls).toEqual([]);
    expect(config()).toBe('');
  });

  it('asks for a token when there is none', async () => {
    expect((await call('POST', '/api/gateway/telegram/test', {})).statusCode).toBe(400);
    expect((await call('POST', '/api/gateway/telegram', { token: '  ' })).statusCode).toBe(400);
  });
});

describe('checking a token', () => {
  it('names the bot when the token is right', async () => {
    expect(await check({ token: ` ${FIRST}\n` })).toMatchObject({ status: 'ok', issues: [], bot: { id: '100200300', username: 'first_bot' } });
  });

  it('tells a typing mistake, an unknown token, a used bot and a missing connection apart', async () => {
    const before = tg.calls.length;
    expect(await check({ token: 'hello' })).toMatchObject({ status: 'error', issues: [{ code: 'format' }] });
    expect(tg.calls.length).toBe(before);
    expect(await check({ token: UNKNOWN })).toMatchObject({ status: 'error', issues: [{ code: 'unauthorized' }] });
    tg.webhook = 'https://other.example/hook';
    expect(await check({ token: FIRST })).toMatchObject({ status: 'warning', issues: [{ code: 'webhook' }], bot: { username: 'first_bot' } });
    tg.webhook = '';
    tg.down = true;
    const offline = await check({ token: FIRST });
    tg.down = false;
    expect(offline).toMatchObject({ status: 'error', issues: [{ code: 'network' }] });
    expect(offline.issues[0].detail).toContain('ECONNREFUSED');
  });

  it('changes nothing and takes no messages', async () => {
    expect(tg.count('getUpdates')).toBe(0);
    expect(config()).toBe('');
    expect((await status()).configured).toBe(false);
  });
});

describe('switching the bot on', () => {
  it('saves nothing when Telegram does not accept the token', async () => {
    expect(await save({ token: UNKNOWN })).toMatchObject({ ok: false, test: { status: 'error' } });
    expect(config()).toBe('');
    expect(ctx.m.gateway.running).toBe(false);
  });

  it('asks before it takes a bot away from another program', async () => {
    tg.webhook = 'https://other.example/hook';
    expect(await save({ token: FIRST })).toMatchObject({ ok: false, needs: 'removeWebhook' });
    expect(tg.webhook).not.toBe('');
    expect(config()).toBe('');
  });

  it('connects at once, without a restart, and keeps the token in a private file', async () => {
    expect(await save({ token: FIRST, removeWebhook: true })).toMatchObject({ ok: true, started: true, configured: true, enabled: true, token: 'config', status: { connected: true, account: '@first_bot' } });
    expect(tg.webhook).toBe('');
    expect(config()).toContain(FIRST);
    if (process.platform !== 'win32') expect(statSync(join(home, 'config.yaml')).mode & 0o777).toBe(0o600);
    await until('the first poll', () => tg.count('getUpdates', FIRST));
  });

  it('links the account that wrote to the bot, and then answers it', async () => {
    tg.write('hello');
    const pending = await until('a pairing code', async () => (await status()).pending[0]);
    expect(pending).toMatchObject({ platform: 'telegram', externalId: '77' });
    await until('the code in the chat', () => tg.sent.find((s) => s.text.includes(pending.code)));
    expect((await call('POST', `/api/gateway/pair/${pending.code}`, {})).statusCode).toBe(200);
    const after = await status();
    expect(after.pending).toEqual([]);
    expect(after.linked).toHaveLength(1);
    const already = tg.sent.length;
    tg.write('are you there?');
    await until('an answer', () => tg.sent.length > already);
    expect(tg.sent.at(-1)!.text).not.toContain('pair');
  });

  it('switches to another bot and leaves the first one alone', async () => {
    expect(await save({ token: SECOND })).toMatchObject({ ok: true, started: true, status: { account: '@second_bot' } });
    expect(config()).toContain(SECOND);
    expect(config()).not.toContain(FIRST);
    await until('the new bot', () => tg.count('getUpdates', SECOND) > 1);
    const old = tg.count('getUpdates', FIRST);
    await pause(150);
    expect(tg.count('getUpdates', FIRST)).toBe(old);
  });

  it('never runs two readers for one bot when it is saved twice at once', async () => {
    const both = await Promise.all([save({}), save({})]);
    expect(both.every((r) => r.ok && r.started && r.token === 'config')).toBe(true);
    expect(ctx.m.gateway.status().filter((a) => a.name === 'telegram')).toHaveLength(1);
    await pause(150);
    const before = tg.count('getUpdates', SECOND);
    await pause(500);
    expect(tg.count('getUpdates', SECOND) - before).toBeLessThan(15); // one reader needs about 50 ms per call
  });

  it('shows that another program reads the same bot, and recovers when it stops', async () => {
    tg.conflict = true;
    const lost = await until('the conflict', async () => { const s = (await status()).status; return s.connected ? undefined : s; });
    expect(lost).toMatchObject({ connected: false, code: 'conflict' });
    tg.conflict = false;
    const back = await until('the recovery', async () => { const s = (await status()).status; return s.connected ? s : undefined; });
    expect(back.error).toBeUndefined();
  });

  it('switches off and on again with the stored token', async () => {
    await call('POST', '/api/gateway/adapters/telegram/disable', {});
    expect(await status()).toMatchObject({ configured: true, enabled: false, token: 'config', status: { connected: false } });
    expect(await save({})).toMatchObject({ ok: true, started: true, enabled: true, status: { connected: true } });
  });
});

describe('removing the bot', () => {
  it('stops it and forgets the token, but keeps the linked account', async () => {
    expect((await call('DELETE', '/api/gateway/telegram')).json()).toMatchObject({ ok: true, configured: false, enabled: false, token: 'none' });
    expect(config()).not.toContain(SECOND);
    expect((await status()).linked).toHaveLength(1);
    await pause(100);
    const before = tg.count('getUpdates');
    await pause(150);
    expect(tg.count('getUpdates')).toBe(before);
  });

  it('never put a token into an answer, the audit log or a status', async () => {
    const all = answers.join('\n') + JSON.stringify(ctx.m.db.all('SELECT * FROM audit'));
    for (const token of [FIRST, SECOND, UNKNOWN]) expect(all).not.toContain(token.split(':')[1]);
    const actions = ctx.m.db.all<{ action: string }>("SELECT action FROM audit WHERE action LIKE 'gateway.telegram.%' ORDER BY seq").map((r) => r.action);
    expect(actions).toEqual(['gateway.telegram.save', 'gateway.telegram.save', 'gateway.telegram.save', 'gateway.telegram.save', 'gateway.telegram.save', 'gateway.telegram.remove']);
  });

  it('uses a token from the environment, and says so', async () => {
    process.env.TELEGRAM_BOT_TOKEN = FIRST;
    try {
      expect(await status()).toMatchObject({ configured: false, token: 'env' });
      expect(await save({})).toMatchObject({ ok: true, started: true, token: 'env', status: { account: '@first_bot' } });
      expect(config()).not.toContain(FIRST);
    } finally {
      await call('DELETE', '/api/gateway/telegram');
      delete process.env.TELEGRAM_BOT_TOKEN;
    }
  });
});

describe('the adapter while it answers', () => {
  it('lets /approve through while the same chat waits for it', async () => {
    const t = new FakeTelegram();
    const logger = { info: () => undefined, warn: () => undefined, debug: () => undefined };
    const adapter = new TelegramAdapter('telegram', { token: FIRST }, { transport: t, logger });
    const seen: string[] = [];
    let release = () => {};
    const approved = new Promise<void>((r) => (release = r));
    await adapter.start(async (m: InboundMessage) => {
      seen.push(m.text);
      if (m.text === 'delete it') await approved;
      if (m.text.startsWith('/approve')) release();
    });
    try {
      t.write('delete it');
      t.write('and then?');
      await until('the first message', () => seen.length === 1);
      await pause(100);
      expect(seen).toEqual(['delete it']); // one chat stays in order
      t.write('/approve 7F3K');
      await until('the rest', () => seen.length === 3);
      expect(seen).toEqual(['delete it', '/approve 7F3K', 'and then?']);
    } finally {
      await adapter.stop();
    }
  });
});

describe('what the card says', () => {
  // @ts-expect-error: plain browser JavaScript without type declarations
  type Card = typeof import('../packages/server/public/js/telegram-setup.js');
  const read = (f: string) => readFileSync(join(__dirname, '..', f), 'utf8');
  const src = read('packages/server/public/js/telegram-setup.js');
  const texts = (lang: string) => JSON.parse(read(`locales/${lang}.json`)).telegram as Record<string, string>;

  it('has an English and a German text for every string, and no unused one', () => {
    const used = new Set([...src.matchAll(/'telegram\.([A-Za-z0-9]+)'/g)].map((x) => x[1]!));
    for (const lang of ['en', 'de']) expect(Object.keys(texts(lang)).sort(), lang).toEqual([...used].sort());
  });

  it('is on the Integrations page for administrators', () => {
    const page = read('packages/server/public/js/panels-admin-core.js');
    expect(page).toMatch(/from '\.\/telegram-setup\.js\?v=\d+\.\d+\.\d+'/);
    expect(page).toContain("isAdmin() ? await api('/api/gateway/telegram')");
  });

  it('puts each state and each reason into its own words', async () => {
    const g = globalThis as Record<string, unknown>;
    g.localStorage ??= { getItem: () => null, setItem: () => undefined, removeItem: () => undefined };
    // @ts-expect-error: plain browser JavaScript without type declarations
    const cardJs = (await import('../packages/server/public/js/telegram-setup.js')) as Card;
    const on = { configured: true, enabled: true, token: 'config' };
    const label = (s: object) => cardJs.telegramState(s as never)[1];
    expect(new Set([label({ configured: false, token: 'none' }), label({ ...on, enabled: false }), label({ ...on, status: { connected: true } }), label({ ...on, status: { connected: false } })]).size).toBe(4);
    const codes = ['format', 'unauthorized', 'webhook', 'conflict', 'network', 'api'];
    expect(new Set(codes.map((c) => cardJs.telegramIssue(c))).size).toBe(codes.length);
  });
});
