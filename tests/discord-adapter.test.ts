/**
 * v5.15.1 — Discord adapter: answers replace the deferred "thinking" response through the
 * interaction webhook, fall back to channel messages without a fresh interaction, and
 * surface Discord API errors. See docs/CHANGELOG_DETAILS.md §2bq.
 */
import { generateKeyPairSync, sign } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { DiscordAdapter, verifyDiscordSignature } from '../packages/gateway/src/adapters/discord.js';
import type { InboundMessage } from '../packages/gateway/src/types.js';
import { MockTransport } from './mock-transport.js';

const logger = { info: () => undefined, warn: () => undefined, debug: () => undefined };
const API = 'https://discord.test/api/v10';

const { publicKey, privateKey } = generateKeyPairSync('ed25519');
// Raw 32-byte public key = last 32 bytes of the SPKI DER encoding.
const PUBLIC_HEX = (publicKey.export({ format: 'der', type: 'spki' }) as Buffer).subarray(-32).toString('hex');

function signed(payload: unknown, ts = '1700000000'): { body: string; headers: Record<string, string> } {
  const body = JSON.stringify(payload);
  const sig = sign(null, Buffer.from(ts + body), privateKey).toString('hex');
  return { body, headers: { 'x-signature-ed25519': sig, 'x-signature-timestamp': ts } };
}

async function adapter(t = new MockTransport()): Promise<{ a: DiscordAdapter; t: MockTransport; inbound: InboundMessage[] }> {
  const a = new DiscordAdapter('discord', { token: 'bot-token', publicKey: PUBLIC_HEX, apiBase: API }, { transport: t, logger });
  const inbound: InboundMessage[] = [];
  await a.start(async (m) => void inbound.push(m));
  t.requests.length = 0; // the checks on start have their own tests
  return { a, t, inbound };
}

const ask = (text: string, channel = 'chan1') => ({
  type: 2,
  application_id: 'app1',
  token: 'itok',
  channel_id: channel,
  member: { user: { id: 'u1', username: 'michael' } },
  data: { name: 'ask', options: [{ name: 'text', value: text }] },
});

const req = (s: { body: string; headers: Record<string, string> }) => ({ method: 'POST', url: '/webhooks/discord', headers: s.headers, query: {}, body: s.body });

describe('Discord interactions', () => {
  it('verifies signatures and rejects tampered bodies', () => {
    const s = signed({ type: 1 });
    expect(verifyDiscordSignature(PUBLIC_HEX, s.body, s.headers['x-signature-ed25519'], s.headers['x-signature-timestamp'])).toBe(true);
    expect(verifyDiscordSignature(PUBLIC_HEX, s.body + ' ', s.headers['x-signature-ed25519'], s.headers['x-signature-timestamp'])).toBe(false);
    expect(verifyDiscordSignature(PUBLIC_HEX, s.body)).toBe(false);
  });

  it('answers PING and returns 401 for unsigned requests', async () => {
    const { a } = await adapter();
    expect(await a.handleWebhook(req(signed({ type: 1 })))).toEqual({ status: 200, body: { type: 1 } });
    expect((await a.handleWebhook({ ...req(signed({ type: 1 })), headers: {} })).status).toBe(401);
  });

  it('defers /ask and hands the text to the gateway', async () => {
    const { a, inbound } = await adapter();
    const res = await a.handleWebhook(req(signed(ask('What is 17 times 23?'))));
    expect(res).toEqual({ status: 200, body: { type: 5 } });
    await new Promise((r) => setTimeout(r, 0));
    expect(inbound).toEqual([{ platform: 'discord', userId: 'u1', chatId: 'chan1', text: 'What is 17 times 23?', displayName: 'michael' }]);
  });
});

describe('Discord replies', () => {
  it('replaces the deferred response, then sends follow-ups, without the bot token', async () => {
    const { a, t } = await adapter();
    await a.handleWebhook(req(signed(ask('hi'))));
    await a.send({ chatId: 'chan1', text: 'x'.repeat(2500) });
    expect(t.requests.map((r) => `${r.method} ${r.url}`)).toEqual([
      `PATCH ${API}/webhooks/app1/itok/messages/@original`,
      `POST ${API}/webhooks/app1/itok`,
    ]);
    expect(t.requests.every((r) => !r.headers.authorization)).toBe(true);
    expect(JSON.parse(t.requests[0]!.body!)).toEqual({ content: 'x'.repeat(2000), allowed_mentions: { parse: [] } });
    // A second reply inside the token lifetime is a follow-up, not another edit.
    await a.send({ chatId: 'chan1', text: 'again' });
    expect(t.last()!.method).toBe('POST');
    expect(t.last()!.url).toBe(`${API}/webhooks/app1/itok`);
  });

  it('falls back to a channel message with the bot token when no interaction is pending', async () => {
    const { a, t } = await adapter();
    await a.send({ chatId: 'chan9', text: 'proactive hello' });
    expect(t.requests).toHaveLength(1);
    expect(t.requests[0]!.url).toBe(`${API}/channels/chan9/messages`);
    expect(t.requests[0]!.headers.authorization).toBe('Bot bot-token');
  });

  it('retries the edit while Discord has not registered the deferred ACK (404)', async () => {
    let calls = 0;
    const t = new MockTransport().on('/messages/@original', () => (++calls === 1 ? { status: 404, body: { message: 'Unknown Message', code: 10008 } } : undefined));
    const { a } = await adapter(t);
    await a.handleWebhook(req(signed(ask('hi'))));
    await a.send({ chatId: 'chan1', text: 'answer' });
    expect(calls).toBe(2);
  });

  it('throws with the Discord error instead of dropping a failed send', async () => {
    const t = new MockTransport().on('/channels/', { status: 403, body: { message: 'Missing Access', code: 50001 } });
    const { a } = await adapter(t);
    await expect(a.send({ chatId: 'chan2', text: 'hello' })).rejects.toThrow('discord: message not accepted, HTTP 403 (Missing Access)');
  });
});

describe('Discord on start', () => {
  const app = (over: object = {}) => ({ id: 'app1', name: 'Helper', verify_key: PUBLIC_HEX, interactions_endpoint_url: 'https://m.test/webhooks/discord', ...over });
  const start = async (t: MockTransport, publicUrl?: string) => {
    const warned: string[] = [];
    const a = new DiscordAdapter('discord', { token: 'bot-' + 'token', publicKey: PUBLIC_HEX, apiBase: API }, { transport: t, logger: { ...logger, warn: (m) => void warned.push(m) }, publicUrl });
    await a.start(async () => undefined);
    return { a, warned };
  };

  it('registers /ask when it is missing, and leaves an existing one alone', async () => {
    const missing = new MockTransport().on('/applications/@me', { body: app() }).on('/commands', (r) => (r.method === 'GET' ? { body: [] } : { status: 201, body: {} }));
    const { a } = await start(missing);
    const posted = missing.requests.filter((r) => r.method === 'POST');
    expect(posted.map((r) => r.url)).toEqual([`${API}/applications/app1/commands`]);
    expect(JSON.parse(posted[0]!.body!)).toMatchObject({ name: 'ask', contexts: [0, 1, 2], integration_types: [0, 1], options: [{ name: 'text', required: true }] });
    expect(a.status()).toMatchObject({ connected: true, account: 'Helper' });
    const there = new MockTransport().on('/applications/@me', { body: app() }).on('/commands', { body: [{ name: 'ask' }] });
    await start(there);
    expect(there.requests.some((r) => r.method === 'POST')).toBe(false);
  });

  it('refuses a wrong token and a public key of another application', async () => {
    await expect(start(new MockTransport().on('/applications/@me', { status: 401, body: { message: '401: Unauthorized' } }))).rejects.toThrow('the bot token was not accepted');
    await expect(start(new MockTransport().on('/applications/@me', { body: app({ verify_key: 'ab'.repeat(32) }) }))).rejects.toThrow('belongs to another application');
  });

  it('says which address is missing, and starts although Discord does not answer', async () => {
    const t = () => new MockTransport().on('/applications/@me', { body: app({ interactions_endpoint_url: null }) }).on('/commands', { body: [{ name: 'ask' }] });
    expect((await start(t(), 'https://m.test/')).a.status().detail).toContain('https://m.test/webhooks/discord');
    const { a, warned } = await start(new MockTransport().on('/applications/@me', { status: 503, body: 'down' }));
    expect(a.status().connected).toBe(true);
    expect(warned).toHaveLength(1);
  });
});
