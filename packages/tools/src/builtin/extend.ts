/**
 * extend_yourself (toolset "skills"): the way from a request to a new tool.
 *
 * Self-extension existed only as a command for the administrator. An agent that was asked to build
 * itself a tool had nothing to call for it and wrote a script into its folder instead. With this tool
 * it hands the wish to the gap service: noted, written, checked in the sandbox and, when the settings
 * allow it, ready within the same run.
 */
import { defineTool, type AnyTool, type CapabilityGap, type SynthesizedToolRecord } from '@mercury/core';
import { arr, bool, params, str } from '../util.js';

/** What the model needs to call the new tool. */
function describe(r: SynthesizedToolRecord): string {
  const d = r.draft;
  return [
    `Name: ${d.name}`,
    `Description: ${d.description}`,
    `Parameters: ${JSON.stringify(d.parameters)}`,
    ...(d.example ? [`Example call that passed the check: ${JSON.stringify(d.example)}`] : []),
  ].join('\n');
}

/** What a person has to do so that the tool can be built or used. */
function whatIsNeeded(gap: CapabilityGap): string {
  const n = gap.needs ?? {};
  const lines: string[] = [];
  if (n.hosts?.length) lines.push(`Allow the host${n.hosts.length > 1 ? 's' : ''} ${n.hosts.join(', ')}: mercury selfextend hosts add ${n.hosts.join(' ')}`);
  const allow = [n.filesystem && 'allowFilesystem', n.network && 'allowNetwork', n.shell && 'allowShell'].filter(Boolean);
  for (const key of allow) lines.push(`Allow it for new tools: mercury config set selfExtension.${key} true`);
  if (n.other) lines.push(n.other);
  return lines.join('\n');
}

export const extendYourself = defineTool<{ need: string; details?: string; examples?: string[]; build_now?: boolean }>({
  name: 'extend_yourself',
  description:
    'Give yourself a new, permanent tool. Use it when the user asks for a new tool or asks you to extend yourself, when a request cannot be done with the tools you have, or when you would have to write the same kind of throwaway program again and again. The tool is written, tested in a sandbox and can be called right after this call returns (within the same answer), unless a permission or approval is missing. Do not use it for a one-off task that existing tools or one short program can do, and do not write a stand-alone script when the user asked for a tool.',
  toolset: 'skills',
  risk: 'moderate',
  sensitive: true,
  // Several model calls and sandbox runs.
  timeoutMs: 15 * 60_000,
  parameters: params(
    {
      need: str('What the tool does, in one sentence, general enough to be used again. Example: "Detect the language of a source file and compile it, for Python, TypeScript, Go, Rust, C and C++"'),
      details: str('Precise requirements: which inputs, what it returns, important cases, limits, which programs or web addresses it uses'),
      examples: arr({ type: 'string' }, 'Real requests that the tool should handle, in the words of the user'),
      build_now: bool('false = only note the need for later. Default true'),
    },
    ['need'],
  ),
  async execute(a, ctx) {
    const gaps = ctx.services.gaps;
    const need = (a.need ?? '').trim();
    if (need.length < 8) return { content: 'Describe in one sentence what the tool should do.', isError: true };
    if (!gaps || !gaps.isEnabled()) {
      return {
        content: 'Mercury may not build tools for itself: self-extension is switched off. An administrator can switch it on with "mercury selfextend enable" or in the Web UI under Self-extension. Tell the user this, and solve the present request with the existing tools if possible.',
        isError: true,
      };
    }
    const spec = [need, a.details?.trim()].filter(Boolean).join('\n\n');
    const gap = gaps.note({ need, spec, examples: (a.examples ?? []).filter((e) => typeof e === 'string' && e.trim()), userId: ctx.principal.userId, runId: ctx.runId, requested: true });
    if (ctx.principal.role !== 'admin') {
      return { content: `Noted (${gap.id}). Only an administrator can have new tools built; the wish is on the list under Self-extension. Solve the present request with the existing tools if possible.`, data: { gap: gap.id, status: gap.status } };
    }
    // Nobody is present in a scheduled run: the need is noted and built by the regular check, within its daily limit.
    if (a.build_now === false || ctx.platform === 'scheduler') {
      return { content: `Noted (${gap.id}). Mercury builds the tool on its own when the need is confirmed. Continue with the existing tools.`, data: { gap: gap.id, status: gap.status } };
    }
    const r = await gaps.build(gap.id, { actor: ctx.principal.username, onProgress: (m) => ctx.emit('gap.progress', { id: gap.id, message: m.slice(0, 300) }) });
    if (!r) return { content: 'The need could not be noted.', isError: true };
    const data = { gap: r.gap.id, status: r.gap.status, ...(r.gap.toolName ? { tool: r.gap.toolName } : {}) };
    if (r.ok && !r.record) return { content: `Nothing to build: ${r.reason}. Call it directly.`, data };
    if (r.ok && r.gap.status === 'built') {
      return { content: `The new tool is ready. You can call it now, in this answer.\n${describe(r.record!)}\n\nIf the request contains something to do with it, do it now with the new tool. Then tell the user its name, what it does and what it cannot do.`, data };
    }
    if (r.ok) {
      return {
        content: `The new tool passed its checks but waits for approval by an administrator, so you cannot call it yet.\n${describe(r.record!)}\n\nHow to approve: mercury selfextend approve ${r.record!.id}, or in the Web UI under Self-extension. Tell the user this.`,
        data,
      };
    }
    const needed = whatIsNeeded(r.gap);
    if (r.gap.status === 'blocked') return { content: `The tool was not built, because something is not allowed or missing: ${r.reason}\n${needed}\nTell the user exactly this. After that the tool can be built with: mercury selfextend build ${r.gap.id}`, data, isError: true };
    return { content: `No draft passed the checks: ${(r.reason ?? 'unknown reason').slice(0, 1200)}\nYou may call this tool once more with more precise details. Otherwise solve the present request with the existing tools and say openly that the tool was not built.`, data, isError: true };
  },
});

export const extendTools: AnyTool[] = [extendYourself];
