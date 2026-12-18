/**
 * v5.16.0 Earned Autonomy: run receipts and undo from chat platforms. A reply whose run used tools
 * carries one receipt line; `/receipt <id>` shows the receipt and `/undo <id> [force]` reverts the
 * run's workspace file changes. Only paired users; another user's receipt reads as not found.
 * The webhook adapter's outbound replies go through tests/mock-transport.ts.
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { InboundMessage } from '@mercury/gateway';
import { MockTransport } from './mock-transport.js';
import { makeMercury, tempDir } from './helpers.js';

describe('gateway /receipt and /undo', () => {
  type Ctx = Awaited<ReturnType<typeof makeMercury>>;
  let ctx: Ctx;
  let transport: MockTransport;
  let work: string;

  beforeEach(async () => {
    transport = new MockTransport();
    work = tempDir('mercury-gw-receipts-');
    ctx = await makeMercury({ gateway: { triage: false, pairing: true }, tools: { approvals: { mode: 'auto' }, jail: { roots: [work] } } }, { transport });
    await ctx.m.gateway.add('hook', { type: 'webhook', secret: 'test-secret', outboundUrl: 'http://hook.test/out' });
    const p = await ctx.m.localPrincipal();
    ctx.m.users.linkIdentity('hook', 'ext-1', p.userId);
  });
  afterEach(async () => {
    await ctx.close();
    rmSync(work, { recursive: true, force: true });
  });

  /** Send one chat message as `from` and return the reply text posted to the outbound URL. */
  async function say(text: string, from = 'ext-1'): Promise<string> {
    const before = transport.requests.length;
    await ctx.m.gateway.onInbound({ platform: 'hook', userId: from, chatId: from, text } as InboundMessage);
    const posted = transport.requests.slice(before).filter((r) => r.url.includes('/out'));
    expect(posted.length).toBeGreaterThan(0);
    return (JSON.parse(posted[posted.length - 1]!.body!) as { text: string }).text;
  }

  /** A turn whose model calls write_file; returns the receipt id from the reply's receipt line. */
  async function writeTurn(rel: string, content: string): Promise<string> {
    const reply = await say(`call:write_file ${JSON.stringify({ path: rel, content })}`);
    const m = /Receipt (r_[0-9a-f]{6}): 1 action, 0 approvals, \$0\.0000\. Reply \/undo (r_[0-9a-f]{6}) to revert file changes\./.exec(reply);
    expect(m, reply).toBeTruthy();
    expect(m![1]).toBe(m![2]);
    return m![1]!;
  }

  it('adds a receipt line under a reply that used tools, and none under a plain reply', async () => {
    await writeTurn('a.txt', 'hello');
    const plain = await say('just chatting');
    expect(plain).toContain('Echo: just chatting');
    expect(plain).not.toContain('Receipt ');
  });

  it('/receipt <id> shows the receipt; without an id it shows the usage', async () => {
    const id = await writeTurn('a.txt', 'hello');
    const text = await say(`/receipt ${id}`);
    expect(text).toMatch(new RegExp(`^Receipt ${id} for run \\S+ \\(chat\\), status issued`));
    expect(text).toContain('1. write_file (moderate): ok, no prompt, reversible');
    expect(text).toContain(`Undo: /undo ${id}`);
    // Telegram-style bot suffix and the run id work too.
    const runId = ctx.m.receipts.get(id)!.runId;
    expect(await say(`/receipt@mercury_bot ${runId}`)).toMatch(new RegExp(`^Receipt ${id}`));
    expect(await say('/receipt')).toBe('Usage: /receipt <receipt id or run id>');
    expect(await say('/undo')).toBe('Usage: /undo <receipt id or run id> [force]');
    expect(await say('/receipt r_000000')).toBe('No receipt "r_000000" that you can see.');
  });

  it('/undo <id> reverts the file change; a second /undo reports it as already restored', async () => {
    const id = await writeTurn('new.txt', 'created by the agent');
    expect(existsSync(join(work, 'new.txt'))).toBe(true);
    expect(await say(`/undo ${id}`)).toBe(`Undo ${id}: 1 file restored.`);
    expect(existsSync(join(work, 'new.txt'))).toBe(false);
    expect(await say(`/undo ${id}`)).toBe(`Undo ${id}: 0 files restored; 1 already restored.`);
    expect(ctx.m.receipts.get(id)!.status).toBe('undone');
  });

  it('/undo skips a file changed after the run; /undo <id> force overwrites it', async () => {
    const f = join(work, 'plan.md');
    const id = await writeTurn('plan.md', 'by the agent');
    writeFileSync(f, 'edited by a person');
    const first = await say(`/undo ${id}`);
    expect(first).toBe(`Undo ${id}: 0 files restored; 1 conflict skipped (changed since the run; use force to overwrite): plan.md.`);
    expect(readFileSync(f, 'utf8')).toBe('edited by a person');
    expect(await say(`/undo ${id} force`)).toBe(`Undo ${id}: 1 file restored.`);
    expect(existsSync(f)).toBe(false);
  });

  it("another paired user cannot see or undo someone else's receipt", async () => {
    const id = await writeTurn('mine.txt', 'mine');
    const bob = await ctx.m.users.register('bob', 'long-password-123', { role: 'user' });
    ctx.m.users.linkIdentity('hook', 'ext-2', bob.id);
    expect(await say(`/receipt ${id}`, 'ext-2')).toBe(`No receipt "${id}" that you can see.`);
    expect(await say(`/undo ${id}`, 'ext-2')).toBe(`No receipt "${id}" that you can see.`);
    expect(readFileSync(join(work, 'mine.txt'), 'utf8')).toBe('mine');
  });

  it('an unpaired sender gets the pairing message, not the receipt', async () => {
    const id = await writeTurn('p.txt', 'x');
    const reply = await say(`/receipt ${id}`, 'stranger');
    expect(reply).toContain('pairing code');
    expect(reply).not.toContain(id);
  });
});
