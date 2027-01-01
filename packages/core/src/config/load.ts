/**
 * Layered configuration loader: defaults < config file < environment < CLI flags.
 * Also provides `.env` loading, dotted-path get/set and config migration.
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import YAML from 'yaml';
import { ConfigSchema, type MercuryConfig } from './schema.js';
import { readMcpFile } from './mcp-file.js';
import { resolveActiveProjectDataDir } from '../projects/manage.js';
import { resolveActiveProfileHome } from '../profiles/manage.js';

export const CONFIG_VERSION = 1;

/**
 * Root of the user's Mercury home (config, data, extensions).
 *
 * Resolution order: an explicit `MERCURY_HOME` always wins; otherwise the active **profile**'s home
 * (Tier-2 #7 — selected via the profile registry / `MERCURY_PROFILE`), falling back to the standard
 * `~/.mercury`. Profiles are opt-in: with no registry, this is exactly the historical behaviour. (Project
 * selection then scopes the data dir *within* this home — see {@link loadConfig}.)
 */
export function mercuryHome(): string {
  if (process.env.MERCURY_HOME && process.env.MERCURY_HOME.trim()) return resolve(process.env.MERCURY_HOME);
  const profileHome = resolveActiveProfileHome();
  return resolve(profileHome ?? join(homedir(), '.mercury'));
}

/**
 * Directory holding bundled assets (locales, docs/help, skills, tools, workflows, personalities).
 * Found by walking up from this module until a folder containing `locales/en.json` exists.
 */
export function assetsDir(): string {
  if (process.env.MERCURY_ASSETS) return resolve(process.env.MERCURY_ASSETS);
  let dir = dirname(fileURLToPath(import.meta.url));
  for (let i = 0; i < 8; i++) {
    if (existsSync(join(dir, 'locales', 'en.json'))) return dir;
    const parent = dirname(dir);
    if (parent === dir) break;
    dir = parent;
  }
  return process.cwd();
}

/** Minimal `.env` parser: KEY=VALUE lines, quotes stripped, never overrides existing env. */
export function loadDotEnv(file: string): void {
  if (!existsSync(file)) return;
  for (const raw of readFileSync(file, 'utf8').split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith('#')) continue;
    const eq = line.indexOf('=');
    if (eq < 0) continue;
    const key = line.slice(0, eq).replace(/^export\s+/, '').trim();
    let value = line.slice(eq + 1).trim();
    if (/^(['"]).*\1$/.test(value)) value = value.slice(1, -1);
    if (process.env[key] === undefined) process.env[key] = value;
  }
}

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => typeof v === 'object' && v !== null && !Array.isArray(v);

/** Names that lead from a plain object to the prototype all objects share. They are never settings. */
export const isPrototypeKey = (key: string): boolean => key === '__proto__' || key === 'constructor' || key === 'prototype';

export function deepMerge(base: Obj, over: Obj): Obj {
  const out: Obj = { ...base };
  for (const [k, v] of Object.entries(over)) {
    if (isPrototypeKey(k)) continue;
    out[k] = isObj(v) && isObj(out[k]) ? deepMerge(out[k] as Obj, v) : v;
  }
  return out;
}

export function getPath(obj: unknown, path: string): unknown {
  return path.split('.').reduce<unknown>((o, k) => (isObj(o) ? o[k] : undefined), obj);
}

export function setPath(obj: Obj, path: string, value: unknown): void {
  const keys = path.split('.');
  if (keys.some(isPrototypeKey)) throw new Error(`"${path}" is not a setting`);
  let cur = obj;
  for (const k of keys.slice(0, -1)) {
    if (!isObj(cur[k])) cur[k] = {};
    cur = cur[k] as Obj;
  }
  cur[keys[keys.length - 1]!] = value;
}

/** Parse a CLI/env string into boolean/number/JSON when it looks like one. */
export function coerceValue(raw: string): unknown {
  if (raw === 'true') return true;
  if (raw === 'false') return false;
  if (/^-?\d+(\.\d+)?$/.test(raw)) return Number(raw);
  if (/^[[{]/.test(raw)) {
    try {
      return JSON.parse(raw);
    } catch {
      /* keep string */
    }
  }
  return raw;
}

/** Well-known env vars plus generic `MERCURY__section__key=value` overrides. */
export function envOverrides(env: NodeJS.ProcessEnv = process.env): Obj {
  const out: Obj = {};
  const map: Record<string, string> = {
    MERCURY_PORT: 'server.port',
    MERCURY_HOST: 'server.host',
    MERCURY_MODEL: 'llm.defaultModel',
    MERCURY_LOG_LEVEL: 'logLevel',
    MERCURY_LOCALE: 'locale',
    MERCURY_LANG: 'locale', // alias for MERCURY_LOCALE; wins when both are set (listed last)
    MERCURY_DATA_DIR: 'dataDir',
    MERCURY_DEBUG: 'debug',
    MERCURY_APPROVALS: 'tools.approvals.mode',
    MERCURY_DECISION_PROVIDER: 'decision.provider',
  };
  for (const [envKey, path] of Object.entries(map)) {
    const v = env[envKey];
    if (v !== undefined && v !== '') setPath(out, path, coerceValue(v));
  }
  for (const [k, v] of Object.entries(env)) {
    if (k.startsWith('MERCURY__') && v !== undefined) {
      setPath(out, k.slice(9).split('__').join('.'), coerceValue(v));
    }
  }
  return out;
}

export interface LoadConfigOptions {
  /** Explicit config file path (else MERCURY_CONFIG, ./mercury.yaml, ~/.mercury/config.yaml). */
  file?: string;
  /** Highest-priority overrides (CLI flags). */
  overrides?: Obj;
  /** Skip reading files and env (tests). */
  isolated?: boolean;
}

export function findConfigFile(explicit?: string): string | undefined {
  const candidates = [explicit, process.env.MERCURY_CONFIG, join(process.cwd(), 'mercury.yaml'), join(mercuryHome(), 'config.yaml')];
  return candidates.find((c): c is string => !!c && existsSync(c));
}

export function readConfigFile(file: string): Obj {
  const text = readFileSync(file, 'utf8');
  const parsed = file.endsWith('.json') ? JSON.parse(text) : YAML.parse(text);
  return migrateConfig(isObj(parsed) ? parsed : {});
}

/**
 * Legacy camelCase proactive-skill toggle keys → the v5.3.1 slug names (the skills are now dynamic
 * text-based SKILL.md files keyed by slug). Existing config.yaml files keep working transparently.
 */
export const LEGACY_PROACTIVE_SKILL_KEYS: Record<string, string> = {
  teamNews: 'team-news',
  calendar: 'calendar-day-ahead',
  movies: 'movie-recommendations',
  productOffers: 'product-offers',
  mail: 'urgent-mail',
  interestNews: 'interest-news',
  stocks: 'stocks-watch',
  travel: 'travel-prep',
  morningBriefing: 'morning-briefing',
};

export function migrateConfig(raw: Obj): Obj {
  const cfg = { ...raw };
  const version = typeof cfg.version === 'number' ? cfg.version : 0;
  if (version < 1 && typeof cfg.model === 'string') {
    setPath(cfg, 'llm.defaultModel', cfg.model);
    delete cfg.model;
  }
  // v5.3.1: map legacy proactive.skills camelCase keys to the new slug names, preserving values and
  // not clobbering an explicitly-set new-slug key.
  const skills = getPath(cfg, 'proactive.skills');
  if (isObj(skills)) {
    const migrated: Obj = {};
    for (const [k, v] of Object.entries(skills)) {
      const slug = LEGACY_PROACTIVE_SKILL_KEYS[k] ?? k;
      if (!(slug in migrated)) migrated[slug] = v;
    }
    // Explicit new-slug keys win over a migrated legacy value for the same skill.
    for (const [k, v] of Object.entries(skills)) {
      if (!(k in LEGACY_PROACTIVE_SKILL_KEYS)) migrated[k] = v;
    }
    setPath(cfg, 'proactive.skills', migrated);
  }
  delete cfg.version;
  return cfg;
}

/**
 * Normalize the v5.3.0 convenience LLM keys into the canonical fields the engine reads (v5.3.0).
 *
 * The config file may express the default + fallback chain either in the historical form
 * (`defaultModel: "provider/model"` + `fallback: [...]`) or the new readable form
 * (`default: { provider, model }` + `fallbacks: [...]`). This folds the new form into the
 * canonical `defaultModel` / `fallback` fields, WITHOUT ever clobbering an explicit historical
 * value — so a config mixing both is deterministic and the old shape keeps precedence:
 *
 *   - `llm.default` → `llm.defaultModel` only while `defaultModel` is still the "auto" sentinel.
 *   - `llm.fallbacks` → `llm.fallback` only while `fallback` is empty.
 *
 * Mutates and returns the same config object. Pure apart from that mutation (no I/O), so it is
 * directly unit-testable.
 */
export function normalizeLlmConfig(config: MercuryConfig): MercuryConfig {
  const llm = config.llm;
  if (llm.default && (!llm.defaultModel || llm.defaultModel === 'auto')) {
    llm.defaultModel = `${llm.default.provider}/${llm.default.model}`;
  }
  if (Array.isArray(llm.fallbacks) && llm.fallbacks.length && (!llm.fallback || llm.fallback.length === 0)) {
    llm.fallback = llm.fallbacks.map((e) => ({ ...e }));
  }
  return config;
}

export interface LoadedConfig {
  config: MercuryConfig;
  file?: string;
  /** What had to be left out while reading, for the log. */
  problems: string[];
}

export function loadConfig(opts: LoadConfigOptions = {}): LoadedConfig {
  let merged: Obj = {};
  let file: string | undefined;
  if (!opts.isolated) {
    loadDotEnv(join(process.cwd(), '.env'));
    loadDotEnv(join(mercuryHome(), '.env'));
    file = findConfigFile(opts.file);
    if (file) merged = deepMerge(merged, readConfigFile(file));
    merged = deepMerge(merged, envOverrides());
  }
  if (opts.overrides) merged = deepMerge(merged, opts.overrides);
  const config = normalizeLlmConfig(ConfigSchema.parse(merged));
  // Project scoping: when no data dir was set explicitly (no config `dataDir`, no MERCURY_DATA_DIR),
  // fall back to the active project's data dir. Explicit config/env/flags always win, and isolated
  // instances (tests) never consult the project registry.
  if (!config.dataDir && !opts.isolated) {
    const projectDir = resolveActiveProjectDataDir(mercuryHome());
    if (projectDir) config.dataDir = projectDir;
  }
  if (!config.dataDir) config.dataDir = mercuryHome();
  config.dataDir = resolve(config.dataDir);
  mkdirSync(config.dataDir, { recursive: true });
  // mcp.json stands beside config.yaml; a server that is in both counts as config.yaml has it.
  const fromMcpFile = opts.isolated ? undefined : readMcpFile(join(mercuryHome(), 'mcp.json'));
  if (fromMcpFile) config.mcp.servers = { ...fromMcpFile.servers, ...config.mcp.servers };
  return { config, file, problems: fromMcpFile?.problems ?? [] };
}

/** Persist a single dotted key into the user config file (creating it if needed). */
export function setConfigValue(path: string, value: unknown, file = join(mercuryHome(), 'config.yaml')): string {
  const raw = existsSync(file) ? readConfigFile(file) : {};
  setPath(raw, path, value);
  // Validate before writing so a typo never corrupts the config.
  ConfigSchema.parse(raw);
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, YAML.stringify({ version: CONFIG_VERSION, ...raw }));
  return file;
}

/**
 * Remove a key from the config file (v5.12.0; e.g. deleting a custom MCP server). Validates the
 * result before writing; a missing path is a no-op. Returns the file path.
 */
export function unsetConfigValue(path: string, file = join(mercuryHome(), 'config.yaml')): string {
  if (!existsSync(file)) return file;
  const raw = readConfigFile(file);
  const keys = path.split('.');
  let cur: Obj = raw;
  for (const k of keys.slice(0, -1)) {
    if (!isObj(cur[k])) return file;
    cur = cur[k] as Obj;
  }
  const last = keys[keys.length - 1]!;
  if (!(last in cur)) return file;
  delete cur[last];
  ConfigSchema.parse(raw);
  writeFileSync(file, YAML.stringify({ version: CONFIG_VERSION, ...raw }));
  return file;
}
