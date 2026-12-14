/**
 * Feature B — new built-in tools:
 *   exec:      run_python, run_shell_script, run_application  (DEFAULT_OFF, gated, dangerous)
 *   documents: document_read, document_write
 *   media:     open_image, open_audio, open_video  (local files)
 * Covers happy paths plus validation / permission-denial where relevant.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Principal } from '@mercury/core';
import { directToolContext } from '@mercury/runtime';
import { makeMercury } from './helpers.js';

let ctx: Awaited<ReturnType<typeof makeMercury>>;
let admin: Principal;
let ws: string; // a jailed workspace directory for file-writing tools
beforeAll(async () => {
  ctx = await makeMercury({}, { startServices: true });
  admin = await ctx.m.localPrincipal(); // local principal is admin
  // Auto-approve so gated tools actually execute in the happy-path cases.
  ctx.m.approvals.setHandler('cli', async () => true);
  ws = join(ctx.m.config.dataDir, 'workspace'); // inside the path jail
  mkdirSync(ws, { recursive: true });
});
afterAll(() => ctx.close());

const run = (name: string, args: Record<string, unknown>, who: Principal = admin) =>
  ctx.m.executor.execute(
    { id: `c${Math.random()}`, name, arguments: args },
    { ...directToolContext(ctx.m, who, 'cli'), workdir: ws },
    { untrustedSeen: false, userRequest: 'test' },
  );

describe('exec toolset (run_python / run_shell_script / run_application)', () => {
  it('is disabled by default — run_python is refused until enabled', async () => {
    const r = await run('run_python', { code: 'print(1)' });
    expect(r.ok).toBe(false);
    expect(r.result.content).toMatch(/disabled/i);
  });

  it('runs Python once the exec toolset is enabled (with approval)', async () => {
    ctx.m.tools.setToolsetEnabled('exec', true);
    ctx.m.config.tools.approvals.mode = 'manual';
    // The exec toolset is red-by-default under the v5.6.1 traffic-light model; an admin who wants it
    // callable marks its tools green (which also bypasses the v5.5.0 code-execution gate). Persists
    // across the following tests in this block (shared config from beforeAll).
    ctx.m.config.tools.approvals.toolStates = { run_python: 'green', run_shell_script: 'green', run_application: 'green' };
    const r = await run('run_python', { code: 'print("hello-exec")' });
    expect(r.ok).toBe(true);
    expect(r.result.content).toContain('hello-exec');
    expect(r.result.content).toContain('exit_code: 0');
  });

  it('run_shell_script runs a bash script', async () => {
    const r = await run('run_shell_script', { script: 'echo bash-$((1+1))', interpreter: 'bash' });
    expect(r.ok).toBe(true);
    expect(r.result.content).toContain('bash-2');
  });

  it('run_application launches an executable on PATH', async () => {
    const r = await run('run_application', { app: 'echo', args: ['app-ran'] });
    expect(r.ok).toBe(true);
    expect(r.result.content).toContain('app-ran');
  });

  it('run_python validates that exactly one of code/path is given', async () => {
    const none = await run('run_python', {});
    expect(none.ok).toBe(false);
    expect(none.result.content).toMatch(/provide either/i);
    const both = await run('run_python', { code: 'x', path: 'y.py' });
    expect(both.ok).toBe(false);
    expect(both.result.content).toMatch(/only one/i);
  });

  it('a non-admin exec call is gated/denied by the host gate', async () => {
    const user = ctx.m.users.principalFor(ctx.m.users.register('execuser', 'password-123'));
    ctx.m.config.tools.hostAccess.nonAdmin = 'deny';
    const r = await run('run_python', { code: 'print(1)' }, user);
    ctx.m.config.tools.hostAccess.nonAdmin = 'approve';
    expect(r.ok).toBe(false);
  });
});

describe('documents toolset (document_read / document_write)', () => {
  it('writes and reads back a Markdown document on disk', async () => {
    const w = await run('document_write', { path: 'doc1.md', content: '# Title\n\nHello body.' });
    expect(w.ok).toBe(true);
    const r = await run('document_read', { path: 'doc1.md' });
    expect(r.ok).toBe(true);
    expect(r.result.content).toContain('Hello body.');
    expect(r.result.content).toMatch(/Words:/);
    expect(r.result.content).toContain('Title'); // heading outline
  });

  it('writes a plain .txt document', async () => {
    const w = await run('document_write', { path: 'note.txt', content: 'plain text line' });
    expect(w.ok).toBe(true);
    const r = await run('document_read', { path: 'note.txt', analyze: false });
    expect(r.result.content).toContain('plain text line');
  });

  it('refuses to overwrite without overwrite=true', async () => {
    await run('document_write', { path: 'dup.md', content: 'a' });
    const second = await run('document_write', { path: 'dup.md', content: 'b' });
    expect(second.ok).toBe(false);
    expect(second.result.content).toMatch(/already exists/i);
  });

  it('rejects an unsupported extension', async () => {
    const r = await run('document_write', { path: 'bad.xyz', content: 'x' });
    expect(r.ok).toBe(false);
    expect(r.result.content).toMatch(/unsupported/i);
  });

  it('document_read errors on a missing file', async () => {
    const r = await run('document_read', { path: 'does-not-exist.md' });
    expect(r.ok).toBe(false);
    expect(r.result.content).toMatch(/no such file/i);
  });
});

describe('media toolset (local open_image / open_audio / open_video)', () => {
  it('opens a local image file and returns a renderable media block', async () => {
    // 1x1 PNG
    const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');
    writeFileSync(join(ws, 'pic.png'), png);
    const r = await run('open_image', { path: 'pic.png' });
    expect(r.ok).toBe(true);
    expect(r.result.content).toContain('```media');
    expect(r.result.content).toContain('pic.png');
  });

  it('rejects a non-image extension for open_image', async () => {
    writeFileSync(join(ws, 'notimg.txt'), 'x');
    const r = await run('open_image', { path: 'notimg.txt' });
    expect(r.ok).toBe(false);
    expect(r.result.content).toMatch(/not a recognised image/i);
  });

  it('open_audio errors on a missing file', async () => {
    const r = await run('open_audio', { path: 'missing.mp3' });
    expect(r.ok).toBe(false);
    expect(r.result.content).toMatch(/no such file/i);
  });
});
