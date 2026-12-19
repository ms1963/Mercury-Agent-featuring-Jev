// Hindsight memory provider for Mercury (bundled plugin, v5.18.0). Talks to a Hindsight server
// (self-hosted Docker image or Hindsight Cloud) over plain HTTP through api.createHttpClient.
// Each Mercury user gets an own memory bank; settings come from env vars (~/.mercury/.env):
//   HINDSIGHT_BASE_URL       default http://localhost:8888 (the same port as Mem0's server; see the help)
//   HINDSIGHT_API_KEY        optional: Authorization: Bearer <key> (Hindsight Cloud or a server with auth on)
//   HINDSIGHT_BANK_TEMPLATE  bank id per user, must contain {userId} (default mercury-{userId})
//   HINDSIGHT_BUDGET         recall budget low | mid | high (default mid)
// API: https://hindsight.ai/oss/openapi.json, https://hindsight.ai/oss/llms.txt
// Every Mercury memory is one Hindsight document (document_id mercury-fact-<factId>), so deleting the
// fact deletes the document and every memory unit Hindsight extracted from it.
import { createHash } from 'node:crypto';

const env = globalThis.process?.env ?? {};
const BUDGETS = ['low', 'mid', 'high'];
const FACT_DOC = /^mercury-(fact|mem)-/;

export default {
  name: 'memory-hindsight',
  version: '1.0.0',
  description: 'Hindsight memory provider: one memory bank per user, recall and an approval-gated reflect tool',
  setup(api) {
    if (typeof api.createHttpClient !== 'function') throw new Error('memory-hindsight needs Mercury 5.18.0 or newer (api.createHttpClient)');
    const key = (env.HINDSIGHT_API_KEY ?? '').trim();
    const baseUrl = (env.HINDSIGHT_BASE_URL ?? '').trim() || 'http://localhost:8888';
    const template = (env.HINDSIGHT_BANK_TEMPLATE ?? '').trim() || 'mercury-{userId}';
    if (!template.includes('{userId}')) throw new Error('memory-hindsight: HINDSIGHT_BANK_TEMPLATE must contain {userId} so every user keeps an own bank');
    if (!/^[A-Za-z0-9_.-]*$/.test(template.replaceAll('{userId}', ''))) throw new Error('memory-hindsight: HINDSIGHT_BANK_TEMPLATE may only use letters, digits, ".", "_" and "-" around {userId}');
    const budget = (env.HINDSIGHT_BUDGET ?? '').trim().toLowerCase() || 'mid';
    if (!BUDGETS.includes(budget)) throw new Error(`memory-hindsight: HINDSIGHT_BUDGET must be low, mid or high, not "${budget}"`);
    const http = api.createHttpClient({ name: 'hindsight', baseUrl, headers: key ? { authorization: `Bearer ${key}` } : {} });
    const redact = typeof api.redactOutbound === 'function' ? api.redactOutbound : (text) => text;

    const bankOf = (userId) => template.replaceAll('{userId}', String(userId).replace(/[^A-Za-z0-9_.-]/g, '_'));
    const bank = (userId, rest) => `/v1/default/banks/${encodeURIComponent(bankOf(userId))}${rest}`;
    const docOf = (userId, content, meta) =>
      meta.factId ? `mercury-fact-${meta.factId}` : `mercury-mem-${createHash('sha256').update(`${userId}\n${content}`).digest('hex').slice(0, 24)}`;
    // Only writes create a bank; recall on a bank that does not exist yet answers 404 (= nothing stored).
    const recallRaw = async (userId, query, signal) => {
      const r = await http.request('POST', bank(userId, '/memories/recall'), { body: { query, budget }, signal, allowStatus: [404] });
      return (Array.isArray(r?.results) ? r.results : []).filter((h) => typeof h?.text === 'string' && h.text && typeof h.id === 'string');
    };
    const deleteDoc = (userId, documentId, signal) =>
      http.request('DELETE', bank(userId, `/documents/${encodeURIComponent(documentId)}`), { signal, allowStatus: [404] });

    api.registerMemoryProvider({
      name: 'hindsight',
      async remember(userId, content, meta = {}) {
        const documentId = docOf(userId, content, meta);
        const metadata = { source: 'mercury', ...(meta.kind ? { kind: String(meta.kind) } : {}), ...(meta.factId ? { mercury_fact: String(meta.factId) } : {}) };
        const tags = Array.isArray(meta.tags) ? meta.tags.filter((t) => typeof t === 'string' && t) : [];
        const item = { content, context: meta.kind ? `mercury ${meta.kind}` : 'mercury memory', document_id: documentId, metadata, ...(tags.length ? { tags } : {}) };
        // Synchronous: the answer comes after fact extraction, so the document exists once it is linked.
        // A retry after a timeout is safe: the same document_id replaces the earlier copy.
        await http.request('POST', bank(userId, '/memories'), { body: { items: [item], async: false }, signal: meta.signal });
        return documentId;
      },
      async recall(userId, query, k, opts = {}) {
        const hits = (await recallRaw(userId, query, opts.signal)).slice(0, k);
        return hits.map((h) => ({
          // The document id is what remember returned, so hits map back to Mercury's facts.
          id: typeof h.document_id === 'string' && h.document_id ? h.document_id : h.id,
          content: h.text,
          ...(typeof h.scores?.final === 'number' ? { score: h.scores.final } : {}),
          ...(typeof h.metadata?.kind === 'string' ? { kind: h.metadata.kind } : {}),
          ...(Array.isArray(h.tags) && h.tags.length ? { tags: h.tags } : {}),
          ...(typeof h.mentioned_at === 'string' ? { createdAt: h.mentioned_at } : {}),
        }));
      },
      async forget(userId, idOrText, opts = {}) {
        if (opts.match !== 'text') {
          await deleteDoc(userId, idOrText, opts.signal);
          return;
        }
        // By text: delete Mercury's own fact documents that match; other memories (synced turns, memories
        // written by other clients) are invalidated one by one: archived and left out of recall.
        const needle = idOrText.toLowerCase();
        const docs = new Set();
        const units = new Set();
        for (const h of await recallRaw(userId, idOrText, opts.signal)) {
          if (!h.text.toLowerCase().includes(needle)) continue;
          if (typeof h.document_id === 'string' && FACT_DOC.test(h.document_id)) docs.add(h.document_id);
          else if (h.type !== 'observation') units.add(h.id);
        }
        for (const d of docs) await deleteDoc(userId, d, opts.signal);
        if (units.size) {
          await http.request('POST', bank(userId, '/memories/invalidate'), {
            body: { memory_ids: [...units], reason: 'forgotten in Mercury' },
            signal: opts.signal,
            allowStatus: [404],
          });
        }
      },
      async health() {
        const r = await http.request('GET', '/health');
        const status = typeof r?.status === 'string' ? r.status : undefined;
        return { ok: status === undefined || status === 'healthy', detail: `hindsight at ${http.baseUrl}${status ? ` (${status})` : ''}` };
      },
      // A session is one document that grows turn by turn (update_mode append), queued asynchronously.
      async syncTurn(userId, sessionId, messages, opts = {}) {
        const content = messages.map((msg) => `${msg.role}: ${msg.content}`).join('\n');
        const item = { content, context: 'mercury conversation turn', document_id: `mercury-session-${sessionId}`, metadata: { source: 'mercury', kind: 'turn', session: String(sessionId) }, update_mode: 'append' };
        await http.request('POST', bank(userId, '/memories'), { body: { items: [item], async: true }, signal: opts.signal });
      },
    });

    api.registerTool({
      name: 'hindsight_reflect',
      description:
        "Ask Hindsight to reason over everything it remembers about the current user and answer a question in prose. Runs an LLM on the Hindsight server; use it for questions that need synthesis across many memories, not for simple lookups.",
      toolset: 'memory',
      risk: 'moderate',
      defaultState: 'yellow',
      source: 'plugin:memory-hindsight',
      parameters: {
        type: 'object',
        properties: {
          query: { type: 'string', description: 'The question to answer from memory' },
          budget: { type: 'string', enum: BUDGETS, description: 'How much memory to search (default low)' },
        },
        required: ['query'],
      },
      async execute(args, ctx) {
        // Only the active provider receives data (memory.external.provider).
        if (api.config?.memory?.external?.provider !== 'hindsight') return { content: 'hindsight_reflect: Hindsight is not the active memory provider (mercury memory provider use hindsight)', isError: true };
        const query = redact(String(args?.query ?? '')).trim();
        if (!query) return { content: 'hindsight_reflect: query is required', isError: true };
        const level = BUDGETS.includes(args?.budget) ? args.budget : 'low';
        const userId = ctx?.principal?.userId ?? 'default';
        // Reflect runs an LLM, so it gets more time than the per-call memory timeout.
        const r = await http.request('POST', bank(userId, '/reflect'), { body: { query, budget: level }, signal: ctx?.signal, timeoutMs: 120_000, allowStatus: [404] });
        if (r === undefined) return { content: 'Hindsight has no memories for this user yet.' };
        const text = typeof r.text === 'string' ? r.text : '';
        return { content: r.abstained ? `Hindsight abstained: ${text || 'not enough information in memory'}` : text || '(empty answer)' };
      },
    });
  },
};
