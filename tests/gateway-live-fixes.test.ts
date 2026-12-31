/**
 * v5.13.0 — adapter fixes found by live tests against real servers on the dev VM
 * (ngircd for IRC, a Conduit homeserver for Matrix). See docs/CHANGELOG_DETAILS.md §2bm.
 */
import { describe, expect, it } from 'vitest';
import { IrcAdapter } from '../packages/gateway/src/adapters/irc.js';
import { MatrixAdapter } from '../packages/gateway/src/adapters/matrix.js';
import { MockTransport } from './mock-transport.js';

const logger = { info: () => undefined, warn: () => undefined, debug: () => undefined };

function ircWithCapture(nick: string): { a: IrcAdapter; sent: string[] } {
  const a = new IrcAdapter('irc', { host: 'x', nick, channels: ['#c'] }, { transport: new MockTransport(), logger });
  const sent: string[] = [];
  (a as unknown as { write: (l: string) => void }).write = (l: string) => void sent.push(l);
  return { a, sent };
}

describe('IRC nick fallback (432/433)', () => {
  it('shortens a nick the server rejects as too long (432) and registers under it', () => {
    const { a, sent } = ircWithCapture('mercurybot');
    a.onData(':irc.example.net 432 * mercurybot :Erroneous nickname\r\n');
    expect(sent).toContain('NICK mercurybo');
    a.onData(':irc.example.net 001 mercurybo :Welcome\r\n');
    expect(a.activeNick).toBe('mercurybo');
    expect(sent).toContain('JOIN #c');
    expect(a.status().error).toBeUndefined();
  });

  it('appends "_" when the nick is in use (433)', () => {
    const { a, sent } = ircWithCapture('mercury');
    a.onData(':srv 433 * mercury :Nickname already in use\r\n');
    expect(sent).toContain('NICK mercury_');
    expect(a.activeNick).toBe('mercury_');
  });

  it('gives up after 3 retries and reports the failure in the status', () => {
    const { a } = ircWithCapture('bot');
    for (let i = 0; i < 4; i++) a.onData(':srv 433 * x :Nickname already in use\r\n');
    expect(a.status().error).toMatch(/rejected nick/);
  });

  it('answers a mention in a channel using the fallback nick', async () => {
    const { a } = ircWithCapture('mercurybot');
    const inbound: Array<{ text: string; mentioned?: boolean }> = [];
    (a as unknown as { sink: (m: { text: string; mentioned?: boolean }) => Promise<void> }).sink = async (m) => void inbound.push(m);
    a.onData(':srv 432 * mercurybot :Erroneous nickname\r\n:srv 001 mercurybo :Welcome\r\n');
    a.onData(':alice!a@h PRIVMSG #c :mercurybo: hello there\r\n');
    await new Promise((r) => setTimeout(r, 0));
    expect(inbound[0]?.text).toBe('hello there');
    expect(inbound[0]?.mentioned).toBe(true);
  });
});

describe('Matrix auto-join on invite', () => {
  const hs = 'https://hs.test';
  function setup(config: Record<string, unknown> = {}) {
    const t = new MockTransport();
    let n = 0;
    t.on('/sync', () => {
      n++;
      if (n === 1) return { body: { next_batch: 's1', rooms: { invite: { '!room:hs': {} } } } };
      return {
        body: {
          next_batch: `s${n}`,
          rooms: {
            join: {
              '!room:hs': {
                timeline: {
                  events: [
                    { type: 'm.room.message', sender: '@alice:hs', event_id: '$old', origin_server_ts: 1, content: { msgtype: 'm.text', body: 'ancient history' } },
                    { type: 'm.room.message', sender: '@alice:hs', event_id: '$new', origin_server_ts: Date.now() + 1000, content: { msgtype: 'm.text', body: 'hello bot' } },
                  ],
                },
              },
            },
          },
        },
      };
    });
    const a = new MatrixAdapter('matrix', { homeserver: hs, token: 'tok', userId: '@bot:hs', ...config }, { transport: t, logger });
    return { a, t };
  }

  it('joins rooms it is invited to and ignores messages older than its start', async () => {
    const { a, t } = setup();
    const inbound: Array<{ text: string; chatId: string }> = [];
    (a as unknown as { poll: () => void }).poll = () => undefined; // no background loop in the test
    await a.start(async (m) => void inbound.push(m as { text: string; chatId: string }));
    expect(t.requests.some((r) => r.method === 'POST' && r.url.endsWith(`/rooms/${encodeURIComponent('!room:hs')}/join`))).toBe(true);
    await a.pollOnce();
    expect(inbound.map((m) => m.text)).toEqual(['hello bot']);
  });

  it('does not join when autoJoin is false', async () => {
    const { a, t } = setup({ autoJoin: false });
    (a as unknown as { poll: () => void }).poll = () => undefined;
    await a.start(async () => undefined);
    expect(t.requests.some((r) => r.url.includes('/join'))).toBe(false);
  });
});
