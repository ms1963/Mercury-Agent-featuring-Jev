/**
 * Messages that a chat platform refuses, and Slack's own rules (GAPS §2cl). A refusal is an error with
 * the platform's reason and shows in the status; it is never silence. Slack answers a refused call with
 * HTTP 200 and `{ ok: false }`, repeats events, and has its own text notation.
 */
import { createHmac } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { adapterFactory } from '../packages/gateway/src/registry.js';
import { fromSlackText, SlackAdapter, toSlackText } from '../packages/gateway/src/adapters/slack.js';
import type { Adapter, InboundMessage } from '../packages/gateway/src/types.js';
import { MockTransport } from './mock-transport.js';

const logger = { info: () => undefined, warn: () => undefined, debug: () => undefined };

/** Made-up account data: enough for each adapter to send. */
const CONFIG: Record<string, Record<string, string>> = {
  facebook: { pageId: 'P', token: 't' },
  homeassistant: { url: 'https://ha.test', token: 't' },
  linkedin: { token: 't', authorUrn: 'urn:li:person:a' },
  matrix: { homeserver: 'https://mx.test', token: 't' },
  mattermost: { url: 'https://mm.test', token: 't' },
  signal: { url: 'https://sig.test', number: '+1' },
  sms: { accountSid: 'AC', authToken: 't', from: '+1' },
  teams: { incomingWebhookUrl: 'https://teams.test/hook', securityToken: 't' },
  telegram: { token: 't' },
  webhook: { secret: 's', outboundUrl: 'https://hook.test/out' },
  whatsapp: { phoneNumberId: 'N', token: 't' },
  x: { consumerSecret: 's', token: 't' },
  discord: { token: 't', publicKey: 'ab' },
};
const createAdapter = (type: string, transport: MockTransport): Adapter => adapterFactory(type)!(type, { type, ...CONFIG[type] }, { transport, logger });

describe('a platform refuses a message', () => {
  it.each(Object.keys(CONFIG))('%s: an error with the reason, visible in the status until a message gets through', async (type) => {
    let refuse = true;
    const t = new MockTransport().on(/./, () => (refuse ? { status: 400, body: { error: { message: 'chat not found' } } } : { status: 200, body: { ok: true } }));
    const a = createAdapter(type, t);
    await expect(a.send({ chatId: 'c1', text: 'hello' })).rejects.toThrow(`${type}: message not accepted, HTTP 400 (chat not found)`);
    expect(a.status()).toMatchObject({ code: 'api', error: expect.stringContaining('chat not found') as string });
    refuse = false;
    await a.send({ chatId: 'c1', text: 'hello' });
    expect(a.status().error).toBeUndefined();
  });

  it('too many requests: one repetition after the pause the platform asks for, none after a long one', async () => {
    let calls = 0;
    const once = createAdapter('webhook', new MockTransport().on(/./, () => (++calls === 1 ? { status: 429, body: { retry_after: 0.01 } } : undefined)));
    await once.send({ chatId: 'c1', text: 'hello' });
    expect(calls).toBe(2);
    calls = 0;
    const long = createAdapter('webhook', new MockTransport().on(/./, () => (++calls, { status: 429, headers: { 'retry-after': '3600' }, body: 'slow down' })));
    await expect(long.send({ chatId: 'c1', text: 'hello' })).rejects.toThrow('HTTP 429 (slow down)');
    expect(calls).toBe(1);
  });
});

describe('Slack', () => {
  const SIGNING = 'sig' + 'ning';
  const make = (t: MockTransport) => new SlackAdapter('slack', { token: 'xoxb-' + 'test', signingSecret: SIGNING, apiBase: 'https://slack.test/api' }, { transport: t, logger });
  const authed = () => new MockTransport().on('/auth.test', { body: { ok: true, user: 'mercury', user_id: 'UBOT', team: 'Acme' } });
  const event = (payload: object) => {
    const body = JSON.stringify(payload);
    const ts = String(Math.floor(Date.now() / 1000));
    return { method: 'POST', url: '/webhooks/slack', query: {}, body, headers: { 'x-slack-request-timestamp': ts, 'x-slack-signature': `v0=${createHmac('sha256', SIGNING).update(`v0:${ts}:${body}`).digest('hex')}` } };
  };
  const started = async (t = authed()) => {
    const a = make(t);
    const inbound: InboundMessage[] = [];
    await a.start(async (m) => void inbound.push(m));
    return { a, t, inbound };
  };

  it('a refusal with HTTP 200 is an error, with the missing permission by name', async () => {
    const { a } = await started(authed().on('/chat.postMessage', { body: { ok: false, error: 'missing_scope', needed: 'chat:write' } }));
    await expect(a.send({ chatId: 'C1', text: 'hi' })).rejects.toThrow('slack chat.postMessage failed: missing_scope, the app needs the permission chat:write');
    expect(a.status().error).toContain('chat:write');
  });

  it('on start: account and workspace, a wrong token stops it, an unreachable Slack does not', async () => {
    expect((await started()).a.status()).toMatchObject({ connected: true, account: '@mercury', detail: 'Events API webhook, workspace Acme' });
    await expect(started(new MockTransport().on('/auth.test', { body: { ok: false, error: 'invalid_auth' } }))).rejects.toThrow('invalid_auth');
    expect((await started(new MockTransport().on('/auth.test', { status: 503, body: 'down' }))).a.status().connected).toBe(true);
  });

  it('handles a repeated event once, and ignores edits, bots and itself', async () => {
    const { a, inbound } = await started();
    const dm = { type: 'event_callback', event_id: 'Ev1', event: { type: 'message', channel_type: 'im', user: 'U1', channel: 'D1', text: 'what is 1 &lt; 2?', ts: '1.0' } };
    expect((await a.handleWebhook(event(dm))).status).toBe(200);
    expect((await a.handleWebhook(event(dm))).status).toBe(200);
    for (const over of [{ subtype: 'message_changed' }, { bot_id: 'B1' }, { user: 'UBOT' }]) await a.handleWebhook(event({ ...dm, event_id: `Ev-${JSON.stringify(over)}`, event: { ...dm.event, ...over } }));
    expect(inbound).toHaveLength(1);
    expect(inbound[0]).toMatchObject({ userId: 'U1', chatId: 'D1', text: 'what is 1 < 2?', isGroup: false, mentioned: true });
    await a.handleWebhook(event({ type: 'event_callback', event_id: 'Ev2', event: { type: 'app_mention', user: 'U1', channel: 'C1', text: '<@UBOT> hello', ts: '2.0' } }));
    expect(inbound[1]).toMatchObject({ chatId: 'C1', text: 'hello', isGroup: true, mentioned: true });
  });

  it('reads links, people and channels', () => {
    expect(fromSlackText('see <https://a.test/x|the page>, <https://b.test>, <mailto:a@b.test|a@b.test>, <@U7|ann> in <#C3|general> <!here>')).toBe('see the page (https://a.test/x), https://b.test, a@b.test, @ann in #general @here');
  });

  it('writes its notation, and an answer can neither ping a channel nor hide a link', () => {
    expect(toSlackText('## Result\n- **one** and [two](https://a.test/?x=1&y=2)\n> quoted\n```js\nif (a < b) **x**\n```')).toBe('*Result*\n• *one* and <https://a.test/?x=1&amp;y=2|two>\n> quoted\n```\nif (a &lt; b) **x**\n```');
    expect(toSlackText('<!channel> <@U1> <https://evil.test|https://bank.test>')).toBe('&lt;!channel&gt; &lt;@U1&gt; &lt;https://evil.test|https://bank.test&gt;');
  });
});
