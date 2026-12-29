/**
 * Approval requests in chat platforms (GAPS §2cm): a yellow tool asks the person in the chat, the instruction can be
 * typed there, the short code is enough, and the answer gets through while the turn in front of it is waiting.
 */
import { generateKeyPairSync, sign } from 'node:crypto';
import { afterEach, describe, expect, it } from 'vitest';
import { ApprovalService, EventBus } from '@mercury/core';
import { approvalReply } from '../packages/gateway/src/base.js';
import { DiscordAdapter } from '../packages/gateway/src/adapters/discord.js';
import { adapterFactory, adapterTypes } from '../packages/gateway/src/registry.js';
import type { Adapter, HttpTransport, OutboundMessage } from '../packages/gateway/src/types.js';
import { makeMercury } from './helpers.js';
import { MockTransport } from './mock-transport.js';

const logger = { info: () => undefined, warn: () => undefined, debug: () => undefined };
const until = async (ok: () => boolean) => {
  for (let i = 0; i < 400 && !ok(); i++) await new Promise((r) => setTimeout(r, 10));
  expect(ok()).toBe(true);
};

let close: (() => Promise<void>) | undefined;
afterEach(async () => {
  await close?.();
  close = undefined;
});

/** A Mercury with a paired user in one made-up chat platform. */
async function chat(over: Partial<Adapter> = {}, approvals: Record<string, unknown> = {}) {
  const ctx = await makeMercury({ gateway: { enabled: true, triage: false }, tools: { approvals: { toolStates: { calculator: 'yellow' }, ...approvals } } });
  close = ctx.close;
  const { m } = ctx;
  const operator = (await m.users.register('ann', 'long-password-123', { role: 'admin' })).id;
  await m.gateway.start();
  const sent: string[] = [];
  await m.gateway.add('chat', { type: 'chat' }, { name: 'chat', type: 'chat', canApprove: true, start: async () => undefined, stop: async () => undefined, status: () => ({ connected: true }), send: async (o: OutboundMessage) => void sent.push(o.text), ...over });
  const say = (text: string, userId = 'u1') => m.gateway.onInbound({ platform: 'chat', userId, chatId: `room-${userId}`, text });
  await say('hello');
  m.pairing.approve(/code is (\w+)\./.exec(sent.pop()!)![1]!, operator, operator);
  return { m, sent, say };
}
const CALL = 'call:calculator {"expression":"6*7"}';

describe('a yellow tool in a chat', () => {
  it.each([['approve', '42', 'Request approved.'], ['deny', 'denied by user', 'Request denied.']])('asks, and "%s" with the short code decides', async (verb, result, confirmed) => {
    const { sent, say } = await chat();
    const turn = say(CALL);
    await until(() => sent.length === 1);
    const code = /Reply approve ([0-9a-f]{4}) or deny \1 within 60 seconds\./.exec(sent[0]!)?.[1];
    expect(sent[0]).toContain('Approval needed: Allow calculator?');
    await say(`${verb} ${code}`);
    await turn;
    expect(sent).toContain(confirmed);
    expect(sent.find((s) => s.includes('Receipt'))).toContain(result);
    await say(`${verb} ${code}`);
    expect(sent.at(-1)).toContain('No pending approval with that id');
  });

  it('nobody is asked where no person can answer', async () => {
    const { sent, say } = await chat({ canApprove: false }, { unattended: 'deny' });
    await say(CALL);
    expect(sent.join('\n')).toContain('no approver is available');
    expect(sent.join('\n')).not.toContain('Approval needed');
  });

  it('shows the commands as they have to be typed in this chat', async () => {
    const { sent, say } = await chat({ typed: (c: string) => `/ask ${c}` });
    const turn = say(CALL);
    await until(() => sent.length === 1);
    expect(sent[0]).toMatch(/Reply \/ask approve (\w{4}) or \/ask deny \1 within/);
    await say(`approve ${/approve (\w{4})/.exec(sent[0]!)![1]}`);
    await turn;
  });
});

describe('which request is meant', () => {
  const setup = () => {
    const bus = new EventBus();
    const s = new ApprovalService(bus, 5000);
    const ids: string[] = [];
    bus.on('approval.request', (e) => void ids.push(String(e.data.id)));
    const ask = (userId: string) => {
      const answer = s.request({ title: 't', detail: 'd', risk: 'safe', tool: 'x', args: {} } as never, { userId, platform: 'chat' });
      return { id: ids.at(-1)!, answer };
    };
    return { s, ask };
  };

  it('the full id or its end, only for the owner or an administrator', async () => {
    const { s, ask } = setup();
    const { id, answer } = ask('ann');
    const ann = { userId: 'ann', role: 'user' };
    expect(s.findFor(id, ann)).toBe(id);
    expect(s.findFor(id.slice(-4).toUpperCase(), ann)).toBe(id);
    expect(s.findFor(id.slice(-3), ann)).toBeUndefined();
    expect(s.findFor(id.slice(-4), { userId: 'bob', role: 'user' })).toBeUndefined();
    expect(s.findFor(id.slice(-4), { userId: 'root', role: 'admin' })).toBe(id);
    s.resolve(id, false);
    await answer;
  });

  it('can be answered by whoever hears about it', async () => {
    const bus = new EventBus();
    const s = new ApprovalService(bus, 5000);
    bus.on('approval.request', (e) => void s.resolve(String(e.data.id), true));
    expect(await s.request({ title: 't', detail: 'd', risk: 'safe', tool: 'x', args: {} } as never, { userId: 'ann', platform: 'chat' })).toBe(true);
  });

  it('ordinary sentences are not answers', () => {
    expect(approvalReply('approve 7F3a')).toEqual({ approve: true, ref: '7F3a' });
    expect(approvalReply('@mercury_bot deny 7f3a')).toEqual({ approve: false, ref: '7f3a' });
    expect(approvalReply('/approve@mercury_bot apr_1')).toEqual({ approve: true, ref: 'apr_1' });
    for (const text of ['approve the budget', 'deny it', 'please approve 7f3a', 'approve 7f3a and go on']) expect(approvalReply(text)).toBeUndefined();
  });
});

describe('the platforms', () => {
  const make = (type: string, t: HttpTransport = new MockTransport(), config: Record<string, unknown> = {}) => adapterFactory(type)!(type, { type, ...config }, { transport: t, logger });

  it('people are asked where the platform vouches for the sender', () => {
    const asks = adapterTypes().filter((type) => make(type).canApprove).sort();
    expect(asks).toEqual(['discord', 'facebook', 'matrix', 'mattermost', 'signal', 'slack', 'teams', 'telegram', 'whatsapp']);
  });

  it('Discord knows only /ask, a Slack channel and a Telegram group need the mention', async () => {
    expect(make('discord').typed!('approve 7f3a', 'c')).toBe('/ask approve 7f3a');
    const slack = make('slack', new MockTransport().on('/auth.test', { body: { ok: true, user: 'merc', user_id: 'U' } }), { token: 't', signingSecret: 's' });
    await slack.start(async () => undefined);
    expect([slack.typed!('deny 7f3a', 'D1'), slack.typed!('deny 7f3a', 'C1')]).toEqual(['deny 7f3a', '@merc deny 7f3a']);
    expect(make('telegram').typed!('deny 7f3a', '5')).toBe('deny 7f3a');
  });

  it.each([
    ['matrix', { homeserver: 'https://mx.test', token: 't', userId: '@bot' }, (text: string, n: number) => ({ next_batch: `s${n}`, rooms: { join: { r1: { timeline: { events: [{ type: 'm.room.message', sender: '@ann', event_id: `e${n}`, content: { body: text } }] } } } } })],
    ['signal', { url: 'https://sig.test', number: '+1', intervalMs: 5 }, (text: string, n: number) => [{ envelope: { sourceNumber: '+2', timestamp: n, dataMessage: { message: text } } }]],
  ])('%s fetches the answer while the turn in front of it is waiting', async (type, config, batch) => {
    const texts = ['do it', 'next task', 'approve 7f3a'];
    let n = 0;
    const answers = new MockTransport().on(/\/sync\?timeout=0/, { body: { next_batch: 's' } }).on(/\/sync|\/v1\/receive/, () => ({ body: batch(texts.shift()!, ++n) }));
    // Without a new message the platform does not answer, as with real long polling.
    const t: HttpTransport = { request: (url, init) => (texts.length ? answers.request(url, init) : new Promise((_r, no) => init?.signal?.addEventListener('abort', () => no(new Error('aborted'))))) };
    const seen: string[] = [];
    let release = (): void => undefined;
    const a = make(type, t, config);
    // The first turn ends only when the approval arrives.
    await a.start(async (m) => {
      seen.push(m.text);
      if (m.text === 'do it') await new Promise<void>((r) => (release = r));
      if (m.text.startsWith('approve')) release();
    });
    await until(() => seen.length === 3);
    await a.stop();
    expect(seen).toEqual(['do it', 'approve 7f3a', 'next task']);
  });

  it('Discord: the confirmation and the answer do not overwrite each other', async () => {
    const { publicKey, privateKey } = generateKeyPairSync('ed25519');
    const hex = (publicKey.export({ format: 'der', type: 'spki' }) as Buffer).subarray(-32).toString('hex');
    const t = new MockTransport();
    const a = new DiscordAdapter('discord', { token: 't', publicKey: hex, apiBase: 'https://d.test' }, { transport: t, logger });
    await a.start(async () => undefined);
    const body = JSON.stringify({ type: 2, application_id: 'app1', token: 'it', channel_id: 'c1', user: { id: 'u1', username: 'ann' }, data: { name: 'ask', options: [{ name: 'text', value: 'approve 7f3a' }] } });
    await a.handleWebhook({ method: 'POST', url: '/', query: {}, body, headers: { 'x-signature-ed25519': sign(null, Buffer.from(`1${body}`), privateKey).toString('hex'), 'x-signature-timestamp': '1' } });
    t.requests.length = 0;
    await Promise.all([a.send({ chatId: 'c1', text: 'Request approved.' }), a.send({ chatId: 'c1', text: 'the answer' })]);
    expect(t.requests.map((r) => `${r.method} ${JSON.parse(r.body!).content}`)).toEqual(['PATCH Request approved.', 'POST the answer']);
  });
});
