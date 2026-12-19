/**
 * Plugin architecture. A plugin is an ES module exporting `default` (or `plugin`)
 * implementing `Plugin`. In `setup(api)` it can register tools, hooks, memory
 * providers, context engines, LLM/decision providers, patterns, workflow templates
 * and gateway adapters.
 */
import { existsSync, readdirSync, statSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import type { Logger } from '../logging/logger.js';
import type { HookHandler, HookName } from './hooks.js';
import type { AnyTool } from '../tools/types.js';
import type { MemoryProvider, ContextEngine } from '../memory/providers.js';
import type { GuardedFetch } from '../memory/external.js';
import type { ProviderHttpClient, ProviderHttpClientOptions } from '../memory/http.js';
import type { LLMProvider } from '../llm/provider.js';
import type { DecisionProvider } from '../decision/types.js';
import type { Pattern } from '../agent/patterns/types.js';
import type { WorkflowTemplate } from '../workflows/types.js';
import type { MercuryConfig } from '../config/schema.js';
import { errorMessage } from '../types/common.js';

export interface PluginAPI {
  config: MercuryConfig;
  logger: Logger;
  registerTool(tool: AnyTool): void;
  registerHook(hook: HookName, handler: HookHandler, priority?: number): void;
  registerMemoryProvider(provider: MemoryProvider): void;
  registerContextEngine(engine: ContextEngine): void;
  registerLLMProvider(provider: LLMProvider): void;
  registerDecisionProvider(provider: DecisionProvider): void;
  registerPattern(pattern: Pattern): void;
  registerWorkflowTemplate(template: WorkflowTemplate): void;
  /** Adapter factories are typed loosely here to keep core independent of the gateway package. */
  registerAdapter(type: string, factory: (config: Record<string, unknown>) => unknown): void;
  /**
   * Egress-guarded fetch (v5.18.0) for plugins that call remote services, e.g. memory providers:
   * SSRF guard, optional `memory.external.allowedHosts`, timeout. Use it instead of global fetch.
   * Optional in the type so existing test doubles of PluginAPI keep compiling.
   */
  safeFetch?: GuardedFetch;
  /**
   * Shared JSON HTTP client for remote providers (v5.18.0), built on `safeFetch`: base URL, auth
   * headers, timeout, errors with status and a short key-free body excerpt. See memory/http.ts.
   */
  createHttpClient?: (opts: ProviderHttpClientOptions) => ProviderHttpClient;
  /**
   * The outbound scrub the memory manager applies to provider traffic (v5.18.0): secrets always, PII
   * when `memory.external.redactPii` is on. For plugin tools that send user text to a provider directly.
   */
  redactOutbound?: (text: string) => string;
}

export interface Plugin {
  name: string;
  version?: string;
  description?: string;
  setup(api: PluginAPI): void | Promise<void>;
  teardown?(): void | Promise<void>;
}

export interface LoadedPlugin {
  name: string;
  version?: string;
  description?: string;
  path: string;
  error?: string;
}

/** Find plugin entry points: `<dir>/<name>.js|.mjs` or `<dir>/<name>/index.js`. */
export function discoverPlugins(dirs: string[], explicit: string[] = []): string[] {
  const found: string[] = explicit.map((p) => resolve(p));
  for (const dir of dirs) {
    if (!existsSync(dir)) continue;
    for (const entry of readdirSync(dir)) {
      const full = join(dir, entry);
      if (/\.(m?js)$/.test(entry)) found.push(full);
      else if (statSync(full).isDirectory()) {
        const idx = ['index.js', 'index.mjs', 'dist/index.js'].map((f) => join(full, f)).find(existsSync);
        if (idx) found.push(idx);
      }
    }
  }
  return [...new Set(found)];
}

export async function loadPlugin(path: string, api: PluginAPI): Promise<{ plugin?: Plugin; info: LoadedPlugin }> {
  try {
    const mod = (await import(pathToFileURL(path).href)) as { default?: Plugin; plugin?: Plugin };
    const plugin = mod.default ?? mod.plugin;
    if (!plugin || typeof plugin.setup !== 'function') throw new Error('module does not export a Plugin (default export with setup())');
    await plugin.setup(api);
    return { plugin, info: { name: plugin.name, version: plugin.version, description: plugin.description, path } };
  } catch (err) {
    api.logger.warn(`plugin failed to load: ${path}`, { error: errorMessage(err) });
    return { info: { name: path.split('/').slice(-2).join('/'), path, error: errorMessage(err) } };
  }
}
