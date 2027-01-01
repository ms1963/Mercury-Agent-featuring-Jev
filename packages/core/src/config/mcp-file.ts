/**
 * `mcp.json`: the file format many MCP servers give in their instructions, so that an entry can be pasted
 * as it is. Both spellings count: `{ "<name>": { ... } }` and `{ "mcpServers": { "<name>": { ... } } }`.
 * The fields are those of `mcp.servers` in config.yaml. Also understood: `type` for `transport`, a missing
 * transport (a `url` means http), and `disabled`.
 */
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { McpServerSchema, type McpServerConfig } from './schema.js';

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => typeof v === 'object' && v !== null && !Array.isArray(v);

export const MCP_SERVER_NAME_RE = /^[\w-]{1,64}$/;

export interface McpFileContent {
  servers: Record<string, McpServerConfig>;
  /** Entries that were left out, and why. */
  problems: string[];
}

/** The part of the file that holds the servers. */
const entriesOf = (raw: Obj): Obj => (isObj(raw.mcpServers) ? raw.mcpServers : raw);

function parse(file: string): Obj {
  const raw: unknown = JSON.parse(readFileSync(file, 'utf8').replace(/^\uFEFF/, '') || '{}');
  if (!isObj(raw)) throw new Error('the file must hold a JSON object');
  return raw;
}

function toServer(entry: Obj): unknown {
  const { type, disabled, ...rest } = entry;
  const kind = entry.transport ?? type ?? (entry.url ? 'http' : 'stdio');
  return {
    ...rest,
    transport: typeof kind === 'string' && /^streamable-?http$/i.test(kind) ? 'http' : kind,
    ...(typeof disabled === 'boolean' && entry.enabled === undefined ? { enabled: !disabled } : {}),
  };
}

/** Read the servers of a file. Never throws: an entry or a file that cannot be used is named in `problems`. */
export function readMcpFile(file: string): McpFileContent {
  const out: McpFileContent = { servers: {}, problems: [] };
  if (!existsSync(file)) return out;
  let entries: Obj;
  try {
    entries = entriesOf(parse(file));
  } catch (err) {
    out.problems.push(`${file} cannot be read: ${(err as Error).message}`);
    return out;
  }
  for (const [name, entry] of Object.entries(entries)) {
    if (!MCP_SERVER_NAME_RE.test(name) || name === '__proto__') {
      out.problems.push(`${file}: "${name}" is left out, a server name has letters, digits, - and _ (at most 64)`);
      continue;
    }
    const parsed = isObj(entry) ? McpServerSchema.safeParse(toServer(entry)) : undefined;
    if (parsed?.success) out.servers[name] = parsed.data;
    else out.problems.push(`${file}: "${name}" is left out, ${parsed ? parsed.error.issues.map((i) => `${i.path.join('.') || 'entry'}: ${i.message}`).join('; ') : 'it is not an object'}`);
  }
  return out;
}

/** True when the file has an entry of this name, whether it can be used or not. */
export function mcpFileHas(file: string, name: string): boolean {
  try {
    return existsSync(file) && Object.hasOwn(entriesOf(parse(file)), name);
  } catch {
    return false;
  }
}

/** Change one entry of the file and leave everything else in it alone. */
export function editMcpFile(file: string, name: string, edit: (entry: Obj) => Obj | undefined): void {
  const raw = parse(file);
  const entries = entriesOf(raw);
  const next = edit(isObj(entries[name]) ? { ...(entries[name] as Obj) } : {});
  if (next) entries[name] = next;
  else delete entries[name];
  writeFileSync(file, `${JSON.stringify(raw, null, 2)}\n`);
}
