/**
 * How the file tools reach a file: inside the folder of the run, past the list of protected files, and through
 * the editor when the run was started from one, so that open files there show the change.
 */
import { existsSync, mkdirSync, readFileSync, unlinkSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import type { FsBridge, ToolContext } from '@mercury/core';
import { assertAllowed, toWorkspaceRelative } from '../coding/index.js';
import { resolvePath } from '../util.js';

/** Human message for an error thrown by the path jail or the deny-list policy. */
export function errMsg(e: unknown): string {
  return e instanceof Error ? e.message : String(e);
}

/** Front-end mediated filesystem for this run (ACP client fs), if one is injected; else undefined. */
export function fsBridgeOf(ctx: ToolContext): FsBridge | undefined {
  const b = ctx.services.extra?.fsBridge;
  return b && typeof b === 'object' ? (b as FsBridge) : undefined;
}

/** Read a text file through the front-end fs bridge when present, else from local disk. */
export async function readText(ctx: ToolContext, abs: string): Promise<string> {
  const bridge = fsBridgeOf(ctx);
  if (bridge?.readText) return bridge.readText(abs);
  return readFileSync(abs, 'utf8');
}

/** Write a text file through the front-end fs bridge when present, else to local disk. Makes missing folders. */
export async function writeText(ctx: ToolContext, abs: string, content: string): Promise<void> {
  mkdirSync(dirname(abs), { recursive: true });
  const bridge = fsBridgeOf(ctx);
  if (bridge?.writeText) return void (await bridge.writeText(abs, content));
  writeFileSync(abs, content);
}

/** Delete a file, if it is still there. Editors have no way to do that for us and notice it by themselves. */
export function removeFile(abs: string): void {
  if (existsSync(abs)) unlinkSync(abs);
}

/**
 * Resolve a tool path through the realpath path jail (confinement) and the coding deny-list
 * (secret/credential stores; git internals on writes). Returns the absolute path and a
 * workspace-relative path for compact output. Throws on violation (callers return an ERROR result).
 */
export function confine(ctx: ToolContext, path: string | undefined, write = false): { abs: string; rel: string } {
  const abs = resolvePath(ctx, path);
  assertAllowed(abs, { write });
  return { abs, rel: toWorkspaceRelative(ctx.workdir, abs) };
}
