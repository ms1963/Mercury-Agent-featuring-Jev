/**
 * The tool folders of a running Mercury: which ones exist, which of them can be used, and what changes
 * while Mercury runs.
 *
 * A tool folder is a folder with a `tool.json`. The places given here may hold such folders or be one (an
 * add-in names its tool folders one by one). A new, changed or removed `tool.json` counts within a few
 * seconds, without a restart, and so does a program of `requires` that was installed meanwhile.
 *
 * One kind of folder is left out of that: folders the file tools of an agent can write. A model could put a
 * program there and would have it running on this computer a second later. Such tools are read once, at
 * the start; what changes in them afterwards waits for a restart (see PolyglotLoadOptions).
 */
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { errorMessage, fileMark, watchFiles, type AnyTool, type MercuryConfig, type ToolRegistry } from '@mercury/core';
import { ManifestSchema, manifestToTool, missingPrograms, type PolyglotLoadOptions } from './runner.js';

/** A tool that is installed but cannot run here, and why. */
export interface UnavailableTool {
  name: string;
  dir: string;
  /** Programs of `requires` that were not found. */
  missing: string[];
}

export interface LoadedToolFolders {
  tools: AnyTool[];
  unavailable: UnavailableTool[];
  errors: string[];
}

/** Every tool folder in the given places: the place itself when it holds a `tool.json`, and its subfolders. */
export function toolFolders(places: string[]): string[] {
  const out = new Set<string>();
  for (const place of places) {
    if (existsSync(join(place, 'tool.json'))) out.add(place);
    let entries: string[] = [];
    try {
      entries = readdirSync(place).sort();
    } catch {
      /* not there (yet), or not a folder */
    }
    for (const e of entries) if (existsSync(join(place, e, 'tool.json'))) out.add(join(place, e));
  }
  return [...out];
}

const sourceOf = (dir: string): string => `polyglot:${dir}`;

/** Read the tools of all folders. A broken `tool.json` is reported, not thrown. */
export function loadPolyglotTools(places: string[], opts: PolyglotLoadOptions & { config?: MercuryConfig; only?: (dir: string) => boolean } = {}): LoadedToolFolders {
  const out: LoadedToolFolders = { tools: [], unavailable: [], errors: [] };
  for (const dir of toolFolders(places)) {
    if (opts.only && !opts.only(dir)) continue;
    const file = join(dir, 'tool.json');
    try {
      const m = ManifestSchema.parse(JSON.parse(readFileSync(file, 'utf8')));
      const missing = missingPrograms(dir, m, opts.config);
      if (missing.length) out.unavailable.push({ name: m.name, dir, missing });
      else out.tools.push(manifestToTool(dir, m, opts));
    } catch (err) {
      out.errors.push(`${file}: ${errorMessage(err)}`);
    }
  }
  return out;
}

export interface ToolFoldersOptions extends PolyglotLoadOptions {
  config: MercuryConfig;
  /** The places to look in, in this order: a later one wins when two tools have the same name. */
  places: () => string[];
  /** Places somebody else keeps an eye on; they are loaded but not watched. */
  notWatched?: () => string[];
  onError?: (message: string) => void;
}

/** Keeps the tool registry in step with the tool folders. */
export class ToolFolders {
  /** Installed tools that cannot run on this computer. */
  unavailable: UnavailableTool[] = [];
  /** Places that were loaded before. In them, a folder the file tools can write no longer counts as new. */
  private loaded = new Set<string>();
  /** Built-in tools that a tool folder of the same name has replaced; they come back when it goes. */
  private replaced = new Map<string, AnyTool>();
  /** What was on disk at the last load. */
  private seen = '';

  constructor(
    private registry: ToolRegistry,
    private opts: ToolFoldersOptions,
  ) {}

  private isOwn(t: AnyTool): boolean {
    return t.source?.startsWith('polyglot:') === true;
  }

  /**
   * Read all folders and bring the registry in line. `approved` is a folder Mercury has just written itself
   * after an approval: it counts even where the file tools could write.
   */
  load(approved?: string): void {
    const places = this.opts.places();
    const before = new Map(this.registry.list().filter((t) => this.isOwn(t)).map((t) => [t.source!, t]));
    const waits = new Set(places.filter((p) => this.loaded.has(p)).flatMap((p) => toolFolders([p])).filter((d) => d !== approved && this.opts.isWritable?.(d)));
    this.seen = this.look();
    const found = loadPolyglotTools(places, { config: this.opts.config, isWritable: this.opts.isWritable, only: (d) => !waits.has(d) });
    // In the order of the places, so that the same tool wins as at the start.
    const byDir = new Map(found.tools.map((t) => [t.source!, t]));
    const tools = toolFolders(places).map((d) => (waits.has(d) ? before.get(sourceOf(d)) : byDir.get(sourceOf(d)))).filter((t): t is AnyTool => !!t);

    for (const t of before.values()) {
      if (this.registry.get(t.name) !== t) continue;
      this.registry.unregister(t.name);
      const builtin = this.replaced.get(t.name);
      if (builtin) this.registry.register(builtin);
    }
    this.replaced.clear();
    for (const t of tools) {
      const holder = this.registry.get(t.name);
      if (holder && !this.isOwn(holder)) {
        if (holder.source !== 'builtin') {
          found.errors.push(`${t.source!.slice('polyglot:'.length)}: the name ${t.name} is taken by ${holder.source ?? 'another tool'}`);
          continue;
        }
        this.replaced.set(t.name, holder);
      }
      this.registry.register(t);
    }
    this.unavailable = [...found.unavailable, ...this.unavailable.filter((u) => waits.has(u.dir))];
    this.loaded = new Set(places);
    for (const e of found.errors) this.opts.onError?.(e);
  }

  /** The watched folders as one text: each `tool.json`, and the programs each tool still misses. */
  private look(): string {
    const skip = new Set(this.opts.notWatched?.() ?? []);
    return toolFolders(this.opts.places().filter((p) => !skip.has(p)))
      .filter((d) => !this.opts.isWritable?.(d))
      .map((d) => `${d} ${fileMark(join(d, 'tool.json'))} ${this.missing(d)}`)
      .join('\n');
  }

  private missing(dir: string): string {
    try {
      return missingPrograms(dir, ManifestSchema.parse(JSON.parse(readFileSync(join(dir, 'tool.json'), 'utf8'))), this.opts.config).join(',');
    } catch {
      return '';
    }
  }

  /** Load again whenever something changed. Returns a stop function. */
  watch(): () => void {
    return watchFiles({ look: () => this.look(), known: () => this.seen, changed: () => this.load(), onError: (e) => this.opts.onError?.(errorMessage(e)) });
  }
}
