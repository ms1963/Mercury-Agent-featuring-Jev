/**
 * Per-tool traffic-light approval state (v5.6.1).
 *
 * A single source of truth for the GREEN / YELLOW / RED state of a tool, reused by the tool executor
 * (enforcement), the server API (`GET /api/tools`, `POST /api/tools/state`), and the CLI
 * (`mercury tools list` / `mercury tools state`). Do NOT duplicate this rule elsewhere.
 *
 *   GREEN  = the agent may always call the tool without an approval prompt.
 *   YELLOW = the agent may call the tool only after a human approves it.
 *   RED    = the tool can never be called.
 *
 * Resolution:
 *   1. An explicit admin override in `config.tools.approvals.toolStates[tool.name]` wins.
 *   2. Otherwise the DEFAULT applies: RED for the `exec` toolset and for `delete_file`; else the
 *      tool's own `defaultState` (v5.18.0, e.g. a plugin tool that should start YELLOW); else GREEN.
 */
import type { MercuryConfig } from '../config/schema.js';

export type ToolTrafficState = 'green' | 'yellow' | 'red';

/** Toolsets whose tools are RED (blocked) by default — they run arbitrary host programs. */
export const DEFAULT_RED_TOOLSETS = new Set<string>(['exec']);

/** Individually destructive tools that are RED by default regardless of their toolset. */
export const DEFAULT_RED_TOOLS = new Set<string>(['delete_file']);

/** The default traffic-light state for a tool when no admin override is set. */
export function defaultToolState(tool: { name: string; toolset?: string; defaultState?: ToolTrafficState }): ToolTrafficState {
  if ((tool.toolset && DEFAULT_RED_TOOLSETS.has(tool.toolset)) || DEFAULT_RED_TOOLS.has(tool.name)) return 'red';
  return tool.defaultState === 'yellow' || tool.defaultState === 'red' ? tool.defaultState : 'green';
}

/** The effective traffic-light state: an explicit admin override, else the computed default. */
export function effectiveToolState(tool: { name: string; toolset?: string; defaultState?: ToolTrafficState }, config: MercuryConfig): ToolTrafficState {
  const override = config.tools.approvals.toolStates[tool.name];
  return override ?? defaultToolState(tool);
}
