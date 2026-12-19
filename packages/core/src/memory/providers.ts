/**
 * Extension interfaces for memory:
 *  - MemoryProvider: external memory backends (Honcho, Mem0, Zep, a vector DB...).
 *    Results are merged into recall alongside Mercury's own semantic memory.
 *  - ContextEngine: contributes extra context to the system prompt for a turn.
 *
 * Since v5.18.0 only the provider selected with `memory.external.provider` receives data; see
 * docs/ARCHITECTURE.md §5.4 for redaction, id links, timeouts, retries and turn sync.
 */

export interface MemoryItem {
  id: string;
  content: string;
  score?: number;
  kind?: string;
  source?: string;
  tags?: string[];
  createdAt?: string;
}

/**
 * Context Mercury passes along with a provider write (v5.18.0). Every field is optional, so a plugin
 * written against the old `Record<string, unknown>` meta keeps working unchanged.
 */
export interface MemoryWriteMeta {
  kind?: string;
  namespace?: string;
  scope?: string;
  tags?: string[];
  source?: string;
  /** Id of the local Mercury fact this write mirrors. */
  factId?: string;
  /** Aborted when Mercury's per-provider timeout (`memory.external.timeoutMs`) expires. */
  signal?: AbortSignal;
  [key: string]: unknown;
}

/** Context Mercury passes along with a provider recall (v5.18.0, all optional). */
export interface MemoryRecallOptions {
  namespace?: string;
  scope?: string;
  sessionId?: string;
  signal?: AbortSignal;
}

/** Options of a provider forget (v5.18.0). `match: 'text'` = the user forgot by text, not by id. */
export interface MemoryForgetOptions {
  match?: 'id' | 'text';
  signal?: AbortSignal;
}

/** One message of a completed turn handed to `syncTurn` (already redacted and fenced). */
export interface MemoryTurnMessage {
  role: 'user' | 'assistant';
  content: string;
}

export interface MemoryProviderHealth {
  ok: boolean;
  detail?: string;
}

export interface MemoryProvider {
  name: string;
  /** Mirror a write. May return the provider's id (string or `{ id }`) so deletes can follow it. */
  remember(userId: string, content: string, meta?: MemoryWriteMeta): Promise<void | string | { id: string }>;
  recall(userId: string, query: string, k: number, opts?: MemoryRecallOptions): Promise<MemoryItem[]>;
  forget?(userId: string, id: string, opts?: MemoryForgetOptions): Promise<void>;
  /** Optional health probe, shown by `mercury memory provider status` and the Memory panel. */
  health?(): Promise<MemoryProviderHealth>;
  /** Optional: store a completed turn (only called when `memory.external.syncTurns` is on). */
  syncTurn?(userId: string, sessionId: string, messages: MemoryTurnMessage[], opts?: { signal?: AbortSignal }): Promise<void>;
}

export interface ContextEngine {
  name: string;
  /**
   * Optional (v5.18.0): the memory provider this engine belongs to. Such an engine only contributes
   * while that provider is the active one (`memory.external.provider`).
   */
  provider?: string;
  /** Return markdown to inject into the system prompt (or empty string). */
  contribute(input: { userId: string; sessionId: string; query: string }): Promise<string>;
}

/** Embedding function: text → vector. */
export interface EmbeddingProvider {
  name: string;
  dims: number;
  embed(texts: string[]): Promise<number[][]>;
}
