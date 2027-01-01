/**
 * Keeps the MCP connections in step with the files they are set up in: `mcp.servers` in config.yaml, `mcp.json`
 * and the variables in `.env`. A server that is added, changed, switched on or off there (by hand, or by
 * `mercury mcp enable` next to a running server) counts within a few seconds.
 *
 * A file the file tools of an agent can write is not read again while Mercury runs: an entry names a
 * program to start on this computer. Changes in such a file wait for a restart.
 */
import { join } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { defaultConfigFile, errorMessage, fileMark, loadDotEnv, McpServerSchema, mcpFilePath, mercuryHome, readConfigFile, readMcpServers, watchFiles, type Logger, type McpServerConfig, type MercuryConfig, type PathJail } from '@mercury/core';
import type { McpClientManager } from '@mercury/mcp';

export interface McpFilesDeps {
  config: MercuryConfig;
  configFile?: string;
  overrides?: Record<string, unknown>;
  mcp: McpClientManager;
  jail: PathJail;
  logger: Logger;
}

const isSet = (name: string): boolean => !!process.env[name];

export class McpFiles {
  /** Files that are read again when they change. */
  private readonly files: string[];
  /** The servers as the files had them when they were read last. */
  private known: Record<string, McpServerConfig> = {};
  /** Servers of a config file that is not read again: an entry of the same name in mcp.json does not count. */
  private readonly fixed = new Set<string>();
  private seen = '';

  constructor(private deps: McpFilesDeps) {
    const configFile = deps.configFile ?? defaultConfigFile();
    this.files = [configFile, mcpFilePath(), join(mercuryHome(), '.env')].filter((f) => this.readable(f));
    if (!this.readable(configFile)) for (const name of Object.keys(serversOf(configFile))) this.fixed.add(name);
  }

  /** False when a change in this file counts only after a restart. */
  readable(file: string): boolean {
    return !this.deps.jail.contains(file);
  }

  private look(): string {
    return this.files.map((f) => `${f} ${fileMark(f)}`).join('\n');
  }

  /** Start to follow the files. Call it before the servers of the start are connected. Returns a stop function. */
  watch(): () => void {
    this.seen = this.look();
    try {
      this.known = this.read();
    } catch {
      /* the config was valid a moment ago; the next change reads it again */
    }
    return watchFiles({ look: () => this.look(), known: () => this.seen, changed: () => this.sync(), onError: (e) => this.deps.logger.warn('MCP servers: reading the files again failed', { error: errorMessage(e) }) });
  }

  private read(): Record<string, McpServerConfig> {
    const { servers, problems } = readMcpServers({ configFile: this.deps.configFile, overrides: this.deps.overrides, readable: (f) => this.readable(f) });
    for (const p of problems) this.deps.logger.warn('mcp.json', { problem: p });
    return servers;
  }

  /** Bring the connections in line with the files. Starting a server is not waited for. */
  sync(): void {
    const { config, mcp, logger } = this.deps;
    this.seen = this.look();
    // Adds variables that were not set so far; a value that is in use stays until a restart.
    const env = join(mercuryHome(), '.env');
    if (this.files.includes(env)) loadDotEnv(env);
    let now: Record<string, McpServerConfig>;
    try {
      now = this.read();
    } catch (err) {
      logger.warn('MCP servers stay as they are: the config file is not valid', { error: errorMessage(err) });
      return;
    }
    const live = config.mcp.servers;
    const started: string[] = [];
    const stopped: string[] = [];
    for (const name of Object.keys(this.known)) {
      if (now[name] || this.fixed.has(name) || !live[name]) continue;
      delete live[name];
      stopped.push(name);
      void mcp.disconnect(name);
    }
    const missing = new Map(mcp.status().map((s) => [s.name, s.missing ?? []]));
    for (const [name, cfg] of Object.entries(now)) {
      if (this.fixed.has(name)) continue;
      const same = live[name] !== undefined && isDeepStrictEqual(McpServerSchema.safeParse(live[name]).data, cfg);
      const waited = missing.get(name) ?? [];
      if (same && !(cfg.enabled && waited.length && waited.every(isSet))) continue;
      live[name] = cfg;
      if (cfg.enabled) {
        started.push(name);
        void mcp.connect(name, cfg);
      } else {
        stopped.push(name);
        void mcp.disconnect(name);
      }
    }
    this.known = now;
    if (started.length || stopped.length) logger.info('MCP servers changed in the files', { started, stopped });
  }
}

/** The servers of one config file, or none when it cannot be read. */
function serversOf(file: string): Record<string, unknown> {
  try {
    return ((readConfigFile(file).mcp as { servers?: Record<string, unknown> } | undefined)?.servers) ?? {};
  } catch {
    return {};
  }
}
