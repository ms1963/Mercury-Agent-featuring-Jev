/**
 * Tool-result formatting conventions (coding backbone §0.7).
 *
 * Coding-tool results begin with a one-line status so the model (and a human reading a transcript) can
 * tell success from failure at a glance:
 *   OK[: <detail>]        — succeeded
 *   PARTIAL: <reason>     — partially succeeded (e.g. output truncated, some items skipped)
 *   ERROR: <reason>       — failed; <reason> must be ACTIONABLE (say what to do next)
 *
 * Helpers return `ToolResult`-shaped objects (`{ content, isError? }`) so tools can return them directly.
 */
import type { ToolResult } from '@mercury/core';

export type StatusTag = 'OK' | 'PARTIAL' | 'ERROR';

/** Success. `detail` is appended after `OK`; `body` (if any) goes on following lines. */
export function ok(detail = '', body = ''): ToolResult {
  const head = detail ? `OK: ${detail}` : 'OK';
  return { content: body ? `${head}\n${body}` : head };
}

/** Partial success (not an error). `reason` explains what is incomplete; `body` carries the payload. */
export function partial(reason: string, body = ''): ToolResult {
  const head = `PARTIAL: ${reason}`;
  return { content: body ? `${head}\n${body}` : head };
}

/** Failure. `reason` MUST be actionable (tell the model how to fix it). Sets isError. */
export function errorResult(reason: string): ToolResult {
  return { content: `ERROR: ${reason}`, isError: true };
}

/**
 * Failure whose text Mercury wrote itself, at most with the arguments of the call. It is not screened and does not
 * mark the run as untrusted. Use `errorResult` as soon as the text contains anything that came from outside.
 */
export function ownErrorResult(reason: string): ToolResult {
  return { ...errorResult(reason), untrusted: false };
}

/** Prefix an existing body with a status tag without the `: detail` form (for raw bodies like file content). */
export function withStatus(tag: StatusTag, body: string): string {
  return `${tag}\n${body}`;
}
