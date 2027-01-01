/**
 * The MCP servers the user has set up: `mcp.servers` in config.yaml, and `mcp.json` beside it. One place to
 * read both and to change an entry where it stands. A server that is in both files counts as config.yaml has it.
 */
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { ConfigSchema, type McpServerConfig } from './schema.js';
import { deepMerge, envOverrides, getPath, mercuryHome, readConfigFile, setConfigValue, setPath, unsetConfigValue } from './load.js';
import { editMcpFile, mcpFileHas, readMcpFile, type McpFileContent } from './mcp-file.js';

export const mcpFilePath = (): string => join(mercuryHome(), 'mcp.json');
export const defaultConfigFile = (): string => join(mercuryHome(), 'config.yaml');

export interface McpSources {
  /** The config file in use (default: config.yaml in the Mercury home). */
  configFile?: string;
  /** Settings given at the start; they win over the files. */
  overrides?: Record<string, unknown>;
  /** A file is skipped when this says no. */
  readable?: (file: string) => boolean;
}

/** Read the servers as the files say now. Throws when config.yaml is not valid; problems of mcp.json are returned. */
export function readMcpServers(src: McpSources = {}): McpFileContent {
  const readable = src.readable ?? (() => true);
  const file = src.configFile ?? defaultConfigFile();
  let merged: Record<string, unknown> = existsSync(file) && readable(file) ? readConfigFile(file) : {};
  merged = deepMerge(merged, envOverrides());
  if (src.overrides) merged = deepMerge(merged, src.overrides);
  const own = ConfigSchema.parse(merged).mcp.servers;
  const extra: McpFileContent = readable(mcpFilePath()) ? readMcpFile(mcpFilePath()) : { servers: {}, problems: [] };
  return { servers: { ...extra.servers, ...own }, problems: extra.problems };
}

const inConfig = (file: string, name: string): boolean => existsSync(file) && Object.hasOwn((getPath(readConfigFile(file), 'mcp.servers') as object | undefined) ?? {}, name);

/**
 * Save a server, or one field of it (`key`, e.g. `enabled` or `env.TOKEN`), in the file that has it; a new
 * one goes to config.yaml. Returns the file.
 */
export function setMcpServer(name: string, value: unknown, configFile = defaultConfigFile(), key?: string): string {
  const file = mcpFilePath();
  if (inConfig(configFile, name) || !mcpFileHas(file, name)) return setConfigValue(`mcp.servers.${name}${key ? `.${key}` : ''}`, value, configFile);
  editMcpFile(file, name, (entry) => {
    if (!key) return { ...(value as McpServerConfig) };
    // The other spelling of the same field must not contradict the new value.
    if (key === 'enabled') delete entry.disabled;
    if (key === 'transport') delete entry.type;
    setPath(entry, key, value);
    return entry;
  });
  return file;
}

/** Remove a server from both files, so that the one in mcp.json does not take the place of the removed one. */
export function removeMcpServer(name: string, configFile = defaultConfigFile()): void {
  unsetConfigValue(`mcp.servers.${name}`, configFile);
  if (mcpFileHas(mcpFilePath(), name)) editMcpFile(mcpFilePath(), name, () => undefined);
}
