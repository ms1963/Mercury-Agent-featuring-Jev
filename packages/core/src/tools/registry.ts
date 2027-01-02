/**
 * Tool registry with toolsets. Toolsets can be enabled/disabled globally
 * (`tools.toolsets`) and per platform (`tools.platforms.<platform>.disabledToolsets`).
 */
import type { MercuryConfig } from '../config/schema.js';
import type { ToolSpec } from '../types/messages.js';
import type { AnyTool } from './types.js';

export interface ToolsetInfo {
  name: string;
  tools: string[];
  enabled: boolean;
}

/** Per-tool enablement, resolved against the three config layers (for the CLI/Web UI). */
export interface ToolState {
  name: string;
  toolset: string;
  /** Effective result of {@link ToolRegistry.isEnabled} (what the model actually sees). */
  enabled: boolean;
  /** Whether the tool's toolset/category is on. */
  toolsetEnabled: boolean;
  /** Which config layer decided `enabled`: 'tool-off' | 'tool-on' | 'category'. */
  via: 'tool-off' | 'tool-on' | 'category';
}

/**
 * Toolsets disabled unless explicitly enabled (they need setup or are risky). The execution toolset
 * (`exec`: run_python / run_shell_script / run_application) is OFF by default — it runs arbitrary host
 * programs, so it is opt-in via `tools.toolsets.exec = true` or by enabling an individual exec tool.
 */
const DEFAULT_OFF = new Set<string>(['exec']);

export class ToolRegistry {
  private tools = new Map<string, AnyTool>();
  private listeners = new Set<() => void>();
  private revision = 0;

  constructor(private config: MercuryConfig) {}

  /** Goes up with every change, so a running loop notices a tool that was added meanwhile. */
  get version(): number {
    return this.revision;
  }

  register(tool: AnyTool): void {
    if (!/^[a-zA-Z0-9_.-]{1,64}$/.test(tool.name)) throw new Error(`Invalid tool name: ${tool.name}`);
    this.tools.set(tool.name, tool);
    this.changed();
  }

  unregister(name: string): void {
    if (this.tools.delete(name)) this.changed();
  }

  /** Remove all tools whose source matches (used by MCP hot reload / plugin unload). */
  unregisterSource(source: string): void {
    for (const [n, t] of this.tools) if (t.source === source) this.tools.delete(n);
    this.changed();
  }

  get(name: string): AnyTool | undefined {
    return this.tools.get(name);
  }

  list(): AnyTool[] {
    return [...this.tools.values()].sort((a, b) => a.toolset.localeCompare(b.toolset) || a.name.localeCompare(b.name));
  }

  onChange(fn: () => void): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  /** Something that decides about the tools of a run was changed in the configuration. */
  touch(): void {
    this.revision += 1;
  }

  private changed(): void {
    this.revision += 1;
    for (const l of this.listeners) l();
  }

  toolsetEnabled(toolset: string, platform?: string): boolean {
    const explicit = this.config.tools.toolsets[toolset];
    if (explicit === false) return false;
    if (explicit === undefined && DEFAULT_OFF.has(toolset)) return false;
    if (platform && this.config.tools.platforms[platform]?.disabledToolsets.includes(toolset)) return false;
    return true;
  }

  setToolsetEnabled(toolset: string, enabled: boolean): void {
    this.config.tools.toolsets[toolset] = enabled;
    this.changed();
  }

  /**
   * Turn a single tool on/off, keeping the two per-tool override lists minimal and intuitive:
   *   - enable: drop it from `disabled`; if its category is OFF, add it to `enabled` so it actually
   *     turns on (otherwise just clear any stale `enabled` entry so it tracks its category).
   *   - disable: drop it from `enabled`; if its category is ON, add it to `disabled` (otherwise just
   *     clear any stale `disabled` entry so it tracks its category).
   * A tool that already matches its category default ends up on neither list.
   */
  setToolEnabled(name: string, enabled: boolean): void {
    const tool = this.tools.get(name);
    const catOn = tool ? this.toolsetEnabled(tool.toolset) : true;
    const dis = new Set(this.config.tools.disabled);
    const ena = new Set(this.config.tools.enabled);
    if (enabled) {
      dis.delete(name);
      if (!catOn) ena.add(name);
      else ena.delete(name);
    } else {
      ena.delete(name);
      if (catOn) dis.add(name);
      else dis.delete(name);
    }
    this.config.tools.disabled = [...dis];
    this.config.tools.enabled = [...ena];
    this.changed();
  }

  /**
   * Effective enablement. Precedence (per-tool overrides category):
   *   1. `tools.disabled`     — explicit per-tool OFF, wins over everything.
   *   2. allowedToolsets      — per-run/per-agent scope (a whitelist; context wins over per-tool ON).
   *   3. `tools.enabled`      — explicit per-tool ON, overrides a disabled category.
   *   4. toolset/category     — the category default (incl. DEFAULT_OFF and per-platform disables).
   */
  isEnabled(tool: AnyTool, platform?: string, allowedToolsets?: string[]): boolean {
    if (this.config.tools.disabled.includes(tool.name)) return false;
    if (allowedToolsets && !allowedToolsets.includes(tool.toolset) && !allowedToolsets.includes(tool.name)) return false;
    if (this.config.tools.enabled.includes(tool.name)) return true;
    return this.toolsetEnabled(tool.toolset, platform);
  }

  /** Resolved per-tool state for every registered tool (powers the CLI list and Web UI). */
  toolStates(platform?: string): ToolState[] {
    return this.list().map((t) => {
      const toolsetEnabled = this.toolsetEnabled(t.toolset, platform);
      const via: ToolState['via'] = this.config.tools.disabled.includes(t.name)
        ? 'tool-off'
        : this.config.tools.enabled.includes(t.name)
          ? 'tool-on'
          : 'category';
      return { name: t.name, toolset: t.toolset, enabled: this.isEnabled(t, platform), toolsetEnabled, via };
    });
  }

  toolsets(platform?: string): ToolsetInfo[] {
    const map = new Map<string, string[]>();
    for (const t of this.list()) map.set(t.toolset, [...(map.get(t.toolset) ?? []), t.name]);
    return [...map.entries()].map(([name, tools]) => ({ name, tools, enabled: this.toolsetEnabled(name, platform) }));
  }

  /** The tools a run may use, filtered by platform, allowed toolsets and an optional predicate. */
  usable(platform?: string, allowedToolsets?: string[], filter: (t: AnyTool) => boolean = () => true): AnyTool[] {
    return this.list().filter((t) => this.isEnabled(t, platform, allowedToolsets) && filter(t));
  }

  /** The same as specs for the LLM. */
  specs(platform?: string, allowedToolsets?: string[], filter?: (t: AnyTool) => boolean): ToolSpec[] {
    return this.usable(platform, allowedToolsets, filter).map((t) => ({ name: t.name, description: t.description, parameters: t.parameters }));
  }
}
