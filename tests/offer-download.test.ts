/**
 * offer_download tool: turns a jailed file (or a whole directory → .zip) into a REAL downloadable
 * attachment via the existing AttachmentStore, so the agent returns a clickable /api/attachments/:id
 * link instead of a fabricated `sandbox:/...` path. Uses a real isolated Mercury (real PathJail +
 * AttachmentStore) so we verify the returned attachment id actually resolves in the store.
 */
import { execFileSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { BUILTIN_TOOLS } from '@mercury/tools';
import type { AnyTool, ToolContext, ToolResult } from '@mercury/core';
import { makeMercury } from './helpers.js';

function asResult(r: string | ToolResult): ToolResult {
  return typeof r === 'string' ? { content: r } : r;
}

function have(bin: string): boolean {
  try {
    execFileSync('sh', ['-c', `command -v ${bin}`], { stdio: 'ignore' });
    return true;
  } catch {
    return false;
  }
}
const hasZip = have('zip');

const offer = BUILTIN_TOOLS.find((t) => t.name === 'offer_download') as AnyTool;

let env: Awaited<ReturnType<typeof makeMercury>>;
let workdir: string;

/** Build a ToolContext backed by the real Mercury services (jail + attachments). */
function ctxFor(): ToolContext {
  return {
    principal: { userId: 'u1', role: 'user' },
    platform: 'test',
    workdir,
    depth: 0,
    services: env.m.services,
    emit() {},
    async requestApproval() {
      return true;
    },
  } as unknown as ToolContext;
}

beforeAll(async () => {
  env = await makeMercury();
  // Workdir inside the jail: the data dir's workspace root is always a jail root.
  workdir = join(env.dir, 'workspace');
  mkdirSync(workdir, { recursive: true });
});
afterAll(async () => {
  await env.close();
});

describe('offer_download tool', () => {
  it('is registered under the files toolset at safe risk', () => {
    expect(offer).toBeTruthy();
    expect(offer.toolset).toBe('files');
    expect(offer.risk).toBe('safe');
    const p = offer.parameters as { properties: Record<string, unknown>; required: string[] };
    expect(Object.keys(p.properties)).toEqual(expect.arrayContaining(['path', 'name']));
    expect(p.required).toEqual(['path']);
  });

  it('saves an existing jailed file and returns an attachment whose id resolves in the store', async () => {
    writeFileSync(join(workdir, 'notes.txt'), 'hello world');
    const r = asResult(await offer.execute({ path: 'notes.txt' }, ctxFor()));
    expect(r.isError).toBeFalsy();
    expect(r.attachments).toHaveLength(1);
    const att = r.attachments![0]!;
    expect(att.name).toBe('notes.txt');
    expect(att.mime).toBe('text/plain');
    // The id must resolve back through the real store (this is what /api/attachments/:id serves).
    const resolved = env.m.attachments.get(att.id);
    expect(resolved).toBeTruthy();
    expect(resolved!.size).toBe(Buffer.byteLength('hello world'));
    expect(env.m.attachments.owner(att.id)).toBe('u1');
  });

  it('honours a custom download name', async () => {
    writeFileSync(join(workdir, 'raw.bin'), 'data');
    const r = asResult(await offer.execute({ path: 'raw.bin', name: 'report.txt' }, ctxFor()));
    expect(r.isError).toBeFalsy();
    expect(r.attachments![0]!.name).toBe('report.txt');
  });

  it('returns isError (not a throw) for a missing path', async () => {
    const r = asResult(await offer.execute({ path: 'does-not-exist.txt' }, ctxFor()));
    expect(r.isError).toBe(true);
    expect(String(r.content)).toMatch(/not found/i);
  });

  (hasZip ? it : it.skip)('zips a whole directory into a downloadable .zip (kind "other", application/zip)', async () => {
    const dir = join(workdir, 'game');
    mkdirSync(join(dir, 'assets'), { recursive: true });
    writeFileSync(join(dir, 'index.html'), '<html></html>');
    writeFileSync(join(dir, 'assets', 'app.js'), 'console.log(1)');
    const r = asResult(await offer.execute({ path: 'game' }, ctxFor()));
    expect(r.isError).toBeFalsy();
    const att = r.attachments![0]!;
    expect(att.name).toBe('game.zip');
    expect(att.mime).toBe('application/zip');
    expect(att.kind).toBe('other');
    const resolved = env.m.attachments.get(att.id)!;
    // The attachment is a valid zip archive (PK magic) that contains the directory tree.
    expect(resolved.path).toBeTruthy();
    const entries = execFileSync('unzip', ['-Z1', resolved.path!], { encoding: 'utf8' });
    expect(entries).toMatch(/game\/index\.html/);
    expect(entries).toMatch(/game\/assets\/app\.js/);
  });

  (hasZip ? it : it.skip)('appends .zip when a directory download name lacks the suffix', async () => {
    const dir = join(workdir, 'bundle');
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, 'a.txt'), 'a');
    const r = asResult(await offer.execute({ path: 'bundle', name: 'archive' }, ctxFor()));
    expect(r.isError).toBeFalsy();
    expect(r.attachments![0]!.name).toBe('archive.zip');
  });
});
