// Supermemory memory provider for Mercury (bundled plugin, v5.18.0). Talks to the Supermemory API v5
// (cloud, or a local server from `npx supermemory local`) over plain HTTP through api.createHttpClient.
// Each Mercury user gets an own namespace; settings come from env vars (~/.mercury/.env):
//   SUPERMEMORY_BASE_URL     default https://api.supermemory.ai (local server: http://localhost:6767)
//   SUPERMEMORY_API_KEY      Authorization: Bearer <key> (required)
//   SUPERMEMORY_NAMESPACE    namespace per user, must contain {userId} (default mercury-{userId})
//   SUPERMEMORY_SEARCH_MODE  hybrid | memories | chunks (default hybrid)
// API: https://supermemory.ai/docs/migration/api-v5, https://api.supermemory.ai/v5/openapi
import { createHash } from 'node:crypto';

const env = globalThis.process?.env ?? {};
const MODES = ['hybrid', 'memories', 'chunks'];

export default {
  name: 'memory-supermemory',
  version: '1.0.0',
  description: 'Supermemory memory provider (API v5): one namespace per user, search and a profile tool',
  setup(api) {
    if (typeof api.createHttpClient !== 'function') throw new Error('memory-supermemory needs Mercury 5.18.0 or newer (api.createHttpClient)');
    const key = (env.SUPERMEMORY_API_KEY ?? '').trim();
    const baseUrl = (env.SUPERMEMORY_BASE_URL ?? '').trim() || 'https://api.supermemory.ai';
    const template = (env.SUPERMEMORY_NAMESPACE ?? '').trim() || 'mercury-{userId}';
    if (!template.includes('{userId}')) throw new Error('memory-supermemory: SUPERMEMORY_NAMESPACE must contain {userId} so every user keeps an own namespace');
    if (!/^[A-Za-z0-9_-]*$/.test(template.replaceAll('{userId}', ''))) throw new Error('memory-supermemory: SUPERMEMORY_NAMESPACE may only use letters, digits, "_" and "-" around {userId}');
    const searchMode = (env.SUPERMEMORY_SEARCH_MODE ?? '').trim().toLowerCase() || 'hybrid';
    if (!MODES.includes(searchMode)) throw new Error(`memory-supermemory: SUPERMEMORY_SEARCH_MODE must be hybrid, memories or chunks, not "${searchMode}"`);
    const http = api.createHttpClient({ name: 'supermemory', baseUrl, headers: key ? { authorization: `Bearer ${key}` } : {} });
    const needKey = () => {
      if (!key) throw new Error('supermemory: SUPERMEMORY_API_KEY is not set');
    };
    const ns = (userId, rest) => `/ns/${encodeURIComponent(template.replaceAll('{userId}', String(userId).replace(/[^A-Za-z0-9_-]/g, '_')))}${rest}`;
    const docOf = (userId, content, meta) =>
      meta.factId ? `mercury-fact-${meta.factId}` : `mercury-mem-${createHash('sha256').update(`${userId}\n${content}`).digest('hex').slice(0, 24)}`;
    const addDoc = (userId, id, content, metadata, signal) => {
      needKey();
      return http.request('POST', ns(userId, '/document'), { body: { content, id, metadata }, signal });
    };
    // A document that is gone counts as deleted; one that is still being processed cannot be deleted yet.
    const deleteDocs = async (userId, ids, signal) => {
      const r = await http.request('DELETE', ns(userId, '/document'), { body: { ids }, signal, allowStatus: [404] });
      const failed = (Array.isArray(r?.errors) ? r.errors : []).filter((e) => !/not found/i.test(String(e?.error ?? '')));
      if (failed.length) throw new Error(`supermemory could not delete ${failed.map((e) => e.id).join(', ')}: ${String(failed[0].error).slice(0, 120)}`);
    };

    api.registerMemoryProvider({
      name: 'supermemory',
      async remember(userId, content, meta = {}) {
        const id = docOf(userId, content, meta);
        const metadata = { source: 'mercury', mercury_doc: id, ...(meta.kind ? { kind: String(meta.kind) } : {}) };
        const r = await addDoc(userId, id, content, metadata, meta.signal);
        return typeof r?.id === 'string' && r.id ? r.id : id;
      },
      async recall(userId, query, k, opts = {}) {
        needKey();
        const r = await http.request('POST', ns(userId, '/search'), { body: { query, searchMode, limit: k }, signal: opts.signal, allowStatus: [404] });
        return (Array.isArray(r?.results) ? r.results : [])
          .map((h) => ({ h, text: typeof h?.memory === 'string' && h.memory ? h.memory : h?.chunk }))
          .filter(({ text }) => typeof text === 'string' && text)
          .map(({ h, text }) => ({
            // Memories carry the metadata of the document they came from, so hits map back to Mercury's facts.
            id: typeof h.metadata?.mercury_doc === 'string' ? h.metadata.mercury_doc : String(h.id),
            content: text,
            ...(typeof h.similarity === 'number' ? { score: h.similarity } : {}),
            ...(typeof h.metadata?.kind === 'string' ? { kind: h.metadata.kind } : {}),
          }));
      },
      async forget(userId, idOrText, opts = {}) {
        needKey();
        if (opts.match !== 'text') return deleteDocs(userId, [idOrText], opts.signal);
        // By text: a dry run of the semantic forget lists candidates; only those containing the text go.
        const needle = idOrText.toLowerCase();
        const r = await http.request('DELETE', ns(userId, '/memories/semantic'), { body: { query: idOrText, dryRun: true }, signal: opts.signal, allowStatus: [404] });
        const ids = (Array.isArray(r?.matches) ? r.matches : []).filter((mm) => typeof mm?.memory === 'string' && mm.memory.toLowerCase().includes(needle)).map((mm) => mm.id);
        if (ids.length) await http.request('DELETE', ns(userId, '/memories'), { body: { ids }, signal: opts.signal, allowStatus: [404] });
      },
      async health() {
        if (!key) return { ok: false, detail: 'supermemory: SUPERMEMORY_API_KEY is not set' };
        await http.request('GET', '/namespaces', { query: { limit: 1 } });
        return { ok: true, detail: `supermemory at ${http.baseUrl}` };
      },
      // Each turn is an own document (the v5 add call has no append); the session id travels as metadata.
      async syncTurn(userId, sessionId, messages, opts = {}) {
        const content = messages.map((msg) => `${msg.role}: ${msg.content}`).join('\n');
        await addDoc(userId, `mercury-turn-${sessionId}-${Date.now().toString(36)}`, content, { source: 'mercury', kind: 'turn', session: String(sessionId) }, opts.signal);
      },
    });

    api.registerTool({
      name: 'supermemory_profile',
      description: "Read the current user's profile from Supermemory: stable facts (static) and recent context (dynamic). Read-only.",
      toolset: 'memory',
      risk: 'safe',
      source: 'plugin:memory-supermemory',
      parameters: { type: 'object', properties: {} },
      async execute(_args, ctx) {
        if (api.config?.memory?.external?.provider !== 'supermemory') return { content: 'supermemory_profile: Supermemory is not the active memory provider (mercury memory provider use supermemory)', isError: true };
        needKey();
        const r = await http.request('POST', ns(ctx?.principal?.userId ?? 'default', '/profile'), { body: {}, signal: ctx?.signal, allowStatus: [404] });
        const list = (xs) => (Array.isArray(xs) ? xs : []).map((x) => (typeof x === 'string' ? x : x?.memory)).filter((x) => typeof x === 'string' && x);
        const stat = list(r?.profile?.static);
        const dyn = list(r?.profile?.dynamic);
        if (!stat.length && !dyn.length) return { content: 'Supermemory has no profile for this user yet.' };
        return { content: [stat.length ? `Static:\n${stat.map((s) => `- ${s}`).join('\n')}` : '', dyn.length ? `Dynamic:\n${dyn.map((s) => `- ${s}`).join('\n')}` : ''].filter(Boolean).join('\n\n') };
      },
    });
  },
};
