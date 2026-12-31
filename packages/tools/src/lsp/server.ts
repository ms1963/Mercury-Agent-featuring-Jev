/**
 * One running language server and the files it was told about. Keeps the two in step: what a tool, a command
 * or the user changed on disk is sent before the next question.
 */
import type { ChildProcessWithoutNullStreams } from 'node:child_process';
import { statSync } from 'node:fs';
import { readSafely } from '@mercury/core';
import { basename, posix, relative, sep } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { LanguageClient, LanguageServerError, type Position, type Range } from './client.js';
import { extensionOf, type LanguageServer } from './languages.js';

export interface Problem {
  line: number;
  column: number;
  severity: 'error' | 'warning' | 'info';
  code: string;
  message: string;
}

export interface Place {
  file: string;
  /** What is at the place: the name itself. */
  range: Range;
  /** The whole definition, when the server says how far it goes. */
  whole?: Range;
  /** class, function, constructor ... */
  kind?: string;
}

export interface FileEdits {
  file: string;
  edits: Array<{ range: Range; newText: string }>;
}

export interface Symbol {
  name: string;
  kind: string;
  file: string;
  range: Range;
  /** The whole definition. */
  whole?: Range;
  /** The class or module it is in. */
  inside?: string;
  depth: number;
}

interface Doc {
  uri: string;
  version: number;
  text: string;
  /** Time and size of the file when its text was read. */
  stamp: string;
  used: number;
  /** When its text was sent last. */
  sent: number;
}

interface Reported {
  at: number;
  version?: number;
  list: RawDiagnostic[];
}

interface RawDiagnostic {
  range: Range;
  severity?: number;
  code?: number | string;
  source?: string;
  message: string;
}

interface Capabilities {
  textDocumentSync?: number | { save?: unknown };
  diagnosticProvider?: { identifier?: string };
  callHierarchyProvider?: unknown;
  implementationProvider?: unknown;
  typeDefinitionProvider?: unknown;
  workspaceSymbolProvider?: unknown;
  renameProvider?: unknown;
}

export interface StartOptions {
  server: LanguageServer;
  root: string;
  kit: string;
  /** Folder as the server sees it, when that is another path than here (a container on Windows). */
  seenAs?: { here: string; there: string };
  inContainer: boolean;
  /** Ends the program. */
  stop: () => void;
}

/** What the kinds of the protocol are called. */
const KINDS = ['', 'file', 'module', 'namespace', 'package', 'class', 'method', 'property', 'field', 'constructor', 'enum', 'interface', 'function', 'variable', 'constant', 'string', 'number', 'boolean', 'array', 'object', 'key', 'null', 'enum member', 'struct', 'event', 'operator', 'type parameter'];
const SEVERITIES = ['error', 'error', 'warning', 'info', 'info'] as const;

/** A question, once the server is ready. */
const ANSWER_MS = 30_000;
/** Loading a project: packages, build scripts, an index. */
const START_MS = 90_000;
const MAX_OPEN = 300;
const MAX_TEXT = 1024 * 1024;

const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));

export class RunningServer {
  readonly client: LanguageClient;
  readonly server: LanguageServer;
  readonly root: string;
  /** Time of the last question. */
  used = Date.now();
  /** Questions that are being answered. */
  busy = 0;
  ended?: string;
  private can: Capabilities = {};
  private docs = new Map<string, Doc>();
  private reported = new Map<string, Reported>();
  private working = new Set<string | number>();
  private quiet?: boolean;
  /** When rust-analyzer last finished `cargo check`, which finds most of the errors. */
  private cargoDone = 0;
  private known?: Map<string, string>;
  private started: Promise<void>;
  /** Problems of a file the last time they were asked for, so that new ones can be told from old ones. */
  readonly before = new Map<string, Problem[]>();

  constructor(
    child: ChildProcessWithoutNullStreams,
    private o: StartOptions,
  ) {
    this.server = o.server;
    this.root = o.root;
    this.client = new LanguageClient(child, {
      onRequest: (method, params) => this.asked(method, params),
      onNotification: (method, params) => this.told(method, params),
      onExit: (reason) => (this.ended = reason),
    });
    this.started = this.initialize();
    this.started.catch(() => undefined);
  }

  /** Wait until the server can answer. */
  ready(): Promise<void> {
    return this.started;
  }

  stop(): void {
    this.ended ??= 'it was stopped';
    // A server that is asked nicely removes its temporary files; it gets a moment for that.
    void this.client.request('shutdown', null, { timeoutMs: 1_000 }).then(() => this.client.notify('exit', null)).catch(() => undefined).finally(() => setTimeout(this.o.stop, 200).unref());
  }

  /** At the end of Mercury there is no time for that. */
  kill(): void {
    this.ended ??= 'it was stopped';
    this.o.stop();
  }

  // -------------------------------------------------------------------------------------------------
  // start
  // -------------------------------------------------------------------------------------------------

  private async initialize(): Promise<void> {
    const { root, kit, inContainer, server } = this.o;
    const symbolKind = { valueSet: Array.from({ length: 26 }, (_, i) => i + 1) };
    const link = { linkSupport: true };
    const r = await this.client.request<{ capabilities?: Capabilities }>(
      'initialize',
      {
        processId: inContainer ? null : process.pid,
        clientInfo: { name: 'Mercury' },
        rootPath: this.there(root),
        rootUri: this.uri(root),
        workspaceFolders: [{ uri: this.uri(root), name: basename(root) }],
        initializationOptions: server.options?.({ root, kit, inContainer }) ?? {},
        capabilities: {
          general: { positionEncodings: ['utf-16'] },
          workspace: {
            applyEdit: false,
            configuration: true,
            workspaceFolders: true,
            didChangeWatchedFiles: { dynamicRegistration: true },
            workspaceEdit: { documentChanges: true, resourceOperations: ['create', 'rename', 'delete'], failureHandling: 'abort' },
            symbol: { symbolKind },
          },
          textDocument: {
            synchronization: { didSave: true },
            publishDiagnostics: { versionSupport: true },
            diagnostic: { relatedDocumentSupport: false },
            definition: link,
            typeDefinition: link,
            implementation: link,
            references: {},
            callHierarchy: {},
            hover: { contentFormat: ['markdown', 'plaintext'] },
            documentSymbol: { hierarchicalDocumentSymbolSupport: true, symbolKind },
            rename: { prepareSupport: true },
          },
          window: { workDoneProgress: true },
          experimental: { serverStatusNotification: true },
        },
      },
      { timeoutMs: START_MS },
    );
    this.can = r?.capabilities ?? {};
    this.client.notify('initialized', {});
    if (server.settings) this.client.notify('workspace/didChangeConfiguration', { settings: server.settings(root) });
  }

  private asked(method: string, params: unknown): { result: unknown } | undefined {
    switch (method) {
      case 'workspace/configuration': {
        const all = this.server.settings?.(this.root) ?? {};
        const items = (params as { items?: Array<{ section?: string }> })?.items ?? [];
        const at = (path: string): unknown => path.split('.').reduce<unknown>((v, k) => (v as Record<string, unknown> | undefined)?.[k], all);
        return { result: items.map((i) => (i.section === 'formattingOptions' ? { tabSize: 2, insertSpaces: true } : ((i.section ? at(i.section) : all) ?? null))) };
      }
      case 'workspace/workspaceFolders':
        return { result: [{ uri: this.uri(this.root), name: basename(this.root) }] };
      case 'workspace/applyEdit':
        return { result: { applied: false, failureReason: 'Mercury changes files itself' } };
      case 'client/registerCapability':
      case 'client/unregisterCapability':
      case 'window/workDoneProgress/create':
      case 'window/showMessageRequest':
      case 'workspace/diagnostic/refresh':
      case 'workspace/semanticTokens/refresh':
      case 'workspace/inlayHint/refresh':
      case 'workspace/codeLens/refresh':
        return { result: null };
      default:
        return undefined;
    }
  }

  private told(method: string, params: unknown): void {
    if (method === 'textDocument/publishDiagnostics') {
      const p = params as { uri: string; version?: number; diagnostics: RawDiagnostic[] };
      const file = this.file(p.uri);
      if (file) this.reported.set(file, { at: Date.now(), version: p.version, list: p.diagnostics ?? [] });
    } else if (method === '$/progress') {
      const p = params as { token: string | number; value?: { kind?: string } };
      const cargo = String(p.token).includes('flycheck');
      if (p.value?.kind === 'begin') this.working.add(p.token);
      else if (p.value?.kind === 'end' && this.working.delete(p.token) && cargo) this.cargoDone = Date.now();
    } else if (method === 'experimental/serverStatus') {
      this.quiet = !!(params as { quiescent?: boolean }).quiescent;
    } else if (method === 'language/status') {
      const { type } = params as { type?: string };
      if (type === 'Starting') this.quiet = false;
      else if (type === 'ServiceReady') this.quiet = true;
    }
  }

  /** Wait until the server has loaded the project. Says no when it still is not through after `ms`. */
  async loaded(ms = START_MS, signal?: AbortSignal): Promise<boolean> {
    const end = Date.now() + ms;
    // Some say that they work only a moment after the first file was opened.
    let calm = 0;
    while (Date.now() < end && !this.ended && !signal?.aborted) {
      calm = this.working.size === 0 && this.quiet !== false ? calm + 1 : 0;
      if (calm >= 3) return true;
      await sleep(60);
    }
    return false;
  }

  // -------------------------------------------------------------------------------------------------
  // files
  // -------------------------------------------------------------------------------------------------

  private there(file: string): string {
    const m = this.o.seenAs;
    return m ? posix.join(m.there, ...relative(m.here, file).split(sep)) : file;
  }

  uri(file: string): string {
    const m = this.o.seenAs;
    return m ? `file://${encodeURI(this.there(file))}` : pathToFileURL(file).href;
  }

  /** The file an address names; `undefined` for anything that is not a file. */
  file(uri: string): string | undefined {
    if (!uri?.startsWith('file:')) return undefined;
    try {
      const m = this.o.seenAs;
      if (!m) return fileURLToPath(uri);
      const path = decodeURIComponent(new URL(uri).pathname);
      return path.startsWith(`${m.there}/`) ? `${m.here}${sep}${path.slice(m.there.length + 1).split('/').join(sep)}` : path;
    } catch {
      return undefined;
    }
  }

  /** Tell the server the content of a file, or what changed in it. Says whether it is one it can work with. */
  open(file: string): boolean {
    let stamp: string;
    try {
      const s = statSync(file);
      if (!s.isFile() || s.size > MAX_TEXT) return false;
      stamp = stampOf(s);
    } catch {
      this.forget(file);
      if (this.known?.delete(file)) this.watched(file, 3);
      return false;
    }
    const doc = this.docs.get(file);
    if (doc) {
      doc.used = Date.now();
      if (doc.stamp === stamp) return true;
      doc.stamp = stamp;
      const text = readSafely(file).toString('utf8');
      if (text === doc.text) return true;
      doc.text = text;
      doc.version++;
      doc.sent = Date.now();
      this.client.notify('textDocument/didChange', { textDocument: { uri: doc.uri, version: doc.version }, contentChanges: [{ text }] });
      this.client.notify('textDocument/didSave', { textDocument: { uri: doc.uri }, text });
      this.known?.set(file, stamp);
      return true;
    }
    if (this.docs.size >= MAX_OPEN) this.forget([...this.docs].sort((a, b) => a[1].used - b[1].used)[0]![0]);
    const uri = this.uri(file);
    const text = readSafely(file).toString('utf8');
    if (this.known && !this.known.has(file)) {
      this.known.set(file, stamp);
      this.watched(file, 1);
    }
    this.docs.set(file, { uri, version: 1, text, stamp, used: Date.now(), sent: Date.now() });
    this.client.notify('textDocument/didOpen', { textDocument: { uri, languageId: this.server.files[extensionOf(file)] ?? 'plaintext', version: 1, text } });
    return true;
  }

  /** Files can be new (1) or gone (3) for others that import them. */
  private watched(file: string, type: 1 | 3): void {
    this.client.notify('workspace/didChangeWatchedFiles', { changes: [{ uri: this.uri(file), type }] });
  }

  private forget(file: string): void {
    const doc = this.docs.get(file);
    if (!doc) return;
    this.docs.delete(file);
    this.reported.delete(file);
    this.before.delete(file);
    this.client.notify('textDocument/didClose', { textDocument: { uri: doc.uri } });
  }

  openFiles(): string[] {
    return [...this.docs].sort((a, b) => b[1].used - a[1].used).map(([f]) => f);
  }

  /** Compare the files of the project with what the server knows, and tell it what is different. */
  sync(files: Iterable<string>): void {
    const now = new Map<string, string>();
    for (const f of files) {
      try {
        now.set(f, stampOf(statSync(f)));
      } catch {
        /* just deleted */
      }
    }
    const changes: Array<{ uri: string; type: number }> = [];
    if (this.known) {
      for (const [f, stamp] of now) {
        const old = this.known.get(f);
        if (old !== stamp) changes.push({ uri: this.uri(f), type: old === undefined ? 1 : 2 });
      }
      for (const f of this.known.keys()) if (!now.has(f)) changes.push({ uri: this.uri(f), type: 3 });
    }
    this.known = now;
    if (changes.length) this.client.notify('workspace/didChangeWatchedFiles', { changes });
    this.refresh();
  }

  /** Send what changed in the open files, and close the ones that are gone. */
  refresh(): void {
    for (const f of [...this.docs.keys()]) this.open(f);
  }

  // -------------------------------------------------------------------------------------------------
  // questions
  // -------------------------------------------------------------------------------------------------

  private async ask<T>(method: string, params: unknown, signal?: AbortSignal, timeoutMs = ANSWER_MS): Promise<T> {
    this.used = Date.now();
    this.busy++;
    try {
      for (let tries = 0; ; tries++) {
        try {
          return await this.client.request<T>(method, params, { timeoutMs, signal });
        } catch (e) {
          // "The content changed": the server was still working on a change and asks to come back.
          const again = e instanceof LanguageServerError && (e.code === -32801 || e.code === -32802);
          if (!again || tries >= 20) throw e;
          await sleep(250);
        }
      }
    } finally {
      this.busy--;
      this.used = Date.now();
    }
  }

  private at(file: string, position: Position): { textDocument: { uri: string }; position: Position } {
    return { textDocument: { uri: this.uri(file) }, position };
  }

  async places(kind: 'definition' | 'typeDefinition' | 'implementation' | 'references', file: string, position: Position, signal?: AbortSignal): Promise<Place[]> {
    if ((kind === 'implementation' && !this.can.implementationProvider) || (kind === 'typeDefinition' && !this.can.typeDefinitionProvider)) throw new LanguageServerError(`the language server for ${this.server.name} cannot answer that`);
    const extra = kind === 'references' ? { context: { includeDeclaration: true } } : {};
    const r = await this.ask<unknown>(`textDocument/${kind}`, { ...this.at(file, position), ...extra }, signal);
    return this.placesOf(r);
  }

  private placesOf(r: unknown): Place[] {
    const out: Place[] = [];
    for (const l of (Array.isArray(r) ? r : r ? [r] : []) as Array<{ uri?: string; range?: Range; targetUri?: string; targetRange?: Range; targetSelectionRange?: Range }>) {
      const file = this.file(l.targetUri ?? l.uri ?? '');
      const range = l.targetSelectionRange ?? l.range;
      if (file && range) out.push({ file, range, whole: l.targetRange });
    }
    return out;
  }

  /** The places with what they are and how far they go; not every server says that by itself. */
  async described(places: Place[], signal?: AbortSignal): Promise<Place[]> {
    const out: Place[] = [];
    for (const p of places) {
      const all = this.open(p.file) ? await this.symbols({ file: p.file }, signal).catch(() => []) : [];
      const s = all.find((s) => s.range.start.line === p.range.start.line && s.range.start.character === p.range.start.character) ?? all.find((s) => s.range.start.line === p.range.start.line);
      const known = p.whole && p.whole.end.line > p.whole.start.line;
      out.push({ ...p, kind: s?.kind, whole: known ? p.whole : (s?.whole ?? p.whole) });
    }
    return out;
  }

  /** Where the function at this place is called: the calling function and the lines of the calls. */
  async callers(file: string, position: Position, signal?: AbortSignal): Promise<Array<Symbol & { calls: Range[] }> | undefined> {
    if (!this.can.callHierarchyProvider) return undefined;
    interface Item { name: string; kind: number; uri: string; selectionRange: Range }
    const items = (await this.ask<Item[] | null>('textDocument/prepareCallHierarchy', this.at(file, position), signal)) ?? [];
    if (!items.length) return undefined;
    const calls = (await this.ask<Array<{ from: Item; fromRanges: Range[] }> | null>('callHierarchy/incomingCalls', { item: items[0] }, signal)) ?? [];
    return calls.flatMap((c) => {
      const f = this.file(c.from.uri);
      return f ? [{ name: c.from.name, kind: KINDS[c.from.kind] ?? '', file: f, range: c.from.selectionRange, depth: 0, calls: c.fromRanges }] : [];
    });
  }

  async hover(file: string, position: Position, signal?: AbortSignal): Promise<string> {
    type Part = string | { value: string };
    const r = await this.ask<{ contents?: Part | Part[] } | null>('textDocument/hover', this.at(file, position), signal);
    const parts = r?.contents === undefined ? [] : Array.isArray(r.contents) ? r.contents : [r.contents];
    return parts.map((p) => (typeof p === 'string' ? p : p.value)).join('\n').trim();
  }

  async symbols(where: { file: string } | { query: string }, signal?: AbortSignal): Promise<Symbol[]> {
    interface Raw { name: string; kind: number; containerName?: string; location?: { uri: string; range?: Range }; selectionRange?: Range; range?: Range; children?: Raw[] }
    const inFile = 'file' in where;
    if (!inFile && !this.can.workspaceSymbolProvider) return [];
    const r = await this.ask<Raw[] | null>(inFile ? 'textDocument/documentSymbol' : 'workspace/symbol', inFile ? { textDocument: { uri: this.uri(where.file) } } : where, signal);
    const out: Symbol[] = [];
    const add = (list: Raw[], depth: number, inside?: string): void => {
      for (const s of list) {
        const file = s.location ? this.file(s.location.uri) : inFile ? where.file : undefined;
        const range = s.selectionRange ?? s.location?.range ?? s.range;
        if (file && range) out.push({ name: s.name, kind: KINDS[s.kind] ?? '', file, range, whole: s.range, inside: s.containerName || inside, depth });
        if (s.children) add(s.children, depth + 1, s.name);
      }
    };
    add(r ?? [], 0);
    return out;
  }

  /** What renaming the name at this place changes. */
  async rename(file: string, position: Position, newName: string, signal?: AbortSignal): Promise<{ files: FileEdits[]; moves: Array<{ from: string; to: string }> }> {
    if (!this.can.renameProvider) throw new LanguageServerError(`the language server for ${this.server.name} cannot rename`);
    interface Change { kind?: string; oldUri?: string; newUri?: string; textDocument?: { uri: string }; edits?: FileEdits['edits'] }
    const r = await this.ask<{ changes?: Record<string, FileEdits['edits']>; documentChanges?: Change[] } | null>('textDocument/rename', { ...this.at(file, position), newName }, signal);
    const files: FileEdits[] = [];
    const moves: Array<{ from: string; to: string }> = [];
    const here = (uri: string | undefined): string => {
      const f = this.file(uri ?? '');
      if (!f) throw new LanguageServerError(`the change would reach something that is not a file: ${uri}`);
      return f;
    };
    for (const c of r?.documentChanges ?? Object.entries(r?.changes ?? {}).map(([uri, edits]): Change => ({ textDocument: { uri }, edits }))) {
      if (c.kind === 'rename') moves.push({ from: here(c.oldUri), to: here(c.newUri) });
      else if (c.kind) throw new LanguageServerError(`the server wants to ${c.kind} a file, which a new name does not need`);
      else if (c.edits?.length) files.push({ file: here(c.textDocument?.uri), edits: c.edits });
    }
    return { files, moves };
  }

  // -------------------------------------------------------------------------------------------------
  // problems
  // -------------------------------------------------------------------------------------------------

  /** Errors and warnings of a file as it is now; `undefined` when there was no answer in time. */
  async problems(file: string, ms: number, signal?: AbortSignal): Promise<Problem[] | undefined> {
    const from = Date.now();
    if (!this.open(file)) return undefined;
    const uri = this.uri(file);
    const left = (): number => Math.max(1, ms - (Date.now() - from));
    let raw: RawDiagnostic[] | undefined;
    try {
      if (this.server.id === 'typescript') raw = await this.typescriptProblems(file, left(), signal);
      else if (this.can.diagnosticProvider) {
        const r = await this.ask<{ kind?: string; items?: RawDiagnostic[] }>('textDocument/diagnostic', { textDocument: { uri }, identifier: this.can.diagnosticProvider.identifier }, signal, left());
        raw = [...(r?.items ?? []), ...(this.server.id === 'rust' ? await this.cargoProblems(file, left) : [])];
      } else raw = await this.published(file, left);
    } catch (e) {
      if (e instanceof LanguageServerError) return undefined;
      throw e;
    }
    if (!raw) return undefined;
    const seen = new Set<string>();
    const out: Problem[] = [];
    for (const d of raw) {
      const p: Problem = {
        line: d.range.start.line + 1,
        column: d.range.start.character + 1,
        severity: SEVERITIES[d.severity ?? 1] ?? 'error',
        code: d.code === undefined || /^\d{6,}$/.test(String(d.code)) ? '' : this.server.id === 'typescript' ? `TS${d.code}` : String(d.code),
        message: d.message.replace(/\s+/g, ' ').trim().slice(0, 400),
      };
      const key = this.server.id === 'rust' ? `${p.line}:${p.column}:${p.code}` : JSON.stringify(p);
      if (!seen.has(key)) out.push(p);
      seen.add(key);
    }
    return out.sort((a, b) => a.line - b.line || a.column - b.column);
  }

  /** rust-analyzer finds some errors itself; `cargo check` runs after a change and finds the others. */
  private async cargoProblems(file: string, left: () => number): Promise<RawDiagnostic[]> {
    const { version, sent } = this.docs.get(file)!;
    const changed = version > 1 ? sent : 0;
    const running = (): boolean => [...this.working].some((t) => String(t).includes('flycheck'));
    while (left() > 1 && !this.ended && (this.cargoDone <= changed || running())) await sleep(40);
    // Until it is through, what it said last is about the file as it was.
    return this.cargoDone > changed ? (this.reported.get(file)?.list ?? []) : [];
  }

  /** What the server sent for the present version of the file, once it says no more. */
  private async published(file: string, left: () => number): Promise<RawDiagnostic[] | undefined> {
    const doc = this.docs.get(file)!;
    const answer = (): Reported | undefined => {
      const r = this.reported.get(file);
      return r && (r.version !== undefined ? r.version >= doc.version : r.at >= doc.sent) ? r : undefined;
    };
    while (left() > 1 && !this.ended) {
      const r = answer();
      if (r && this.working.size === 0 && Date.now() - r.at > 250) return r.list;
      await sleep(40);
    }
    return answer()?.list;
  }

  /** `tsserver` gives an exact answer when asked directly; what it publishes comes in several parts. */
  private async typescriptProblems(file: string, ms: number, signal?: AbortSignal): Promise<RawDiagnostic[]> {
    interface TsDiagnostic { start: { line: number; offset: number }; end: { line: number; offset: number }; text: string; code?: number; category: string }
    const ask = async (command: string): Promise<RawDiagnostic[]> => {
      const r = await this.ask<{ body?: TsDiagnostic[] }>('workspace/executeCommand', { command: 'typescript.tsserverRequest', arguments: [command, { file: this.there(file) }, {}] }, signal, ms);
      return (r?.body ?? []).map((d) => ({
        range: { start: { line: d.start.line - 1, character: d.start.offset - 1 }, end: { line: d.end.line - 1, character: d.end.offset - 1 } },
        severity: d.category === 'error' ? 1 : d.category === 'warning' ? 2 : 3,
        code: d.code,
        message: d.text,
      }));
    };
    const [syntax, types] = await Promise.all([ask('syntacticDiagnosticsSync'), ask('semanticDiagnosticsSync')]);
    return [...syntax, ...types];
  }
}

const stampOf = (s: { mtimeMs: number; size: number }): string => `${s.mtimeMs}:${s.size}`;
