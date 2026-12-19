// Mem0 memory provider for Mercury (bundled plugin, v5.18.0). Talks to a self-hosted Mem0 server
// (MEM0_MODE=oss, the default) or to the Mem0 Platform (MEM0_MODE=platform) over plain HTTP through
// api.createHttpClient: no mem0ai SDK, so no SDK telemetry. Settings come from env vars (~/.mercury/.env):
//   MEM0_MODE      oss | platform (default oss)
//   MEM0_BASE_URL  default http://localhost:8888 (oss) or https://api.mem0.ai (platform)
//   MEM0_API_KEY   oss: X-API-Key (optional when the server runs with AUTH_DISABLED=true);
//                  platform: Authorization: Token <key> (required)
//   MEM0_AGENT_ID  optional: writes and searches are scoped to this agent_id as well as the user
//   MEM0_INFER     true = Mem0 extracts facts with its own LLM (default false: Mercury's facts are stored verbatim)
// API: https://docs.mem0.ai/open-source/features/rest-api (oss),
//      https://docs.mem0.ai/api-reference/memory/add-memories (platform)

const env = globalThis.process?.env ?? {};
const flag = (v, dflt) => (v === undefined || String(v).trim() === '' ? dflt : /^(1|true|yes|on)$/i.test(String(v).trim()));
const sleep = (ms, signal) =>
  new Promise((resolve) => {
    const t = setTimeout(resolve, ms);
    signal?.addEventListener('abort', () => (clearTimeout(t), resolve()), { once: true });
  });
/** Memory ids from an add / event result list (`{ id, memory, event }`); DELETE/NONE events are skipped. */
const idsOf = (results) =>
  (Array.isArray(results) ? results : [])
    .filter((r) => r && (r.event === undefined || r.event === 'ADD' || r.event === 'UPDATE'))
    .map((r) => r.id ?? r.memory_id)
    .filter((id) => typeof id === 'string' && id);

export default {
  name: 'memory-mem0',
  version: '1.0.0',
  description: 'Mem0 memory provider: self-hosted Mem0 server or the Mem0 Platform, over plain HTTP',
  setup(api) {
    if (typeof api.createHttpClient !== 'function') throw new Error('memory-mem0 needs Mercury 5.18.0 or newer (api.createHttpClient)');
    const mode = (env.MEM0_MODE ?? '').trim().toLowerCase() || 'oss';
    if (mode !== 'oss' && mode !== 'platform') throw new Error(`memory-mem0: MEM0_MODE must be oss or platform, not "${mode}"`);
    const platform = mode === 'platform';
    const key = (env.MEM0_API_KEY ?? '').trim();
    const agentId = (env.MEM0_AGENT_ID ?? '').trim();
    const infer = flag(env.MEM0_INFER, false);
    const baseUrl = (env.MEM0_BASE_URL ?? '').trim() || (platform ? 'https://api.mem0.ai' : 'http://localhost:8888');
    const headers = !key ? {} : platform ? { authorization: `Token ${key}` } : { 'x-api-key': key };
    const http = api.createHttpClient({ name: 'mem0', baseUrl, headers });
    const paths = platform
      ? { add: '/v3/memories/add/', search: '/v3/memories/search/', memory: (id) => `/v1/memories/${encodeURIComponent(id)}/` }
      : { add: '/memories', search: '/search', memory: (id) => `/memories/${encodeURIComponent(id)}` };
    const needKey = () => {
      if (platform && !key) throw new Error('mem0: MEM0_API_KEY is not set (required with MEM0_MODE=platform)');
    };
    const entity = (userId) => (agentId ? { user_id: userId, agent_id: agentId } : { user_id: userId });

    const add = (userId, messages, extra, signal) => {
      needKey();
      return http.request('POST', paths.add, { body: { messages, ...entity(userId), ...extra }, signal });
    };
    const search = async (userId, query, k, signal) => {
      needKey();
      const r = await http.request('POST', paths.search, { body: { query, filters: entity(userId), top_k: k }, signal });
      const list = Array.isArray(r?.results) ? r.results : Array.isArray(r) ? r : [];
      return list.filter((h) => typeof h?.id === 'string' && typeof h.memory === 'string');
    };
    const del = (id, signal) => http.request('DELETE', paths.memory(id), { signal, allowStatus: [404] });
    const getEvent = (eventId, signal) => http.request('GET', `/v1/event/${encodeURIComponent(eventId)}/`, { signal, allowStatus: [404] });

    // Platform adds are asynchronous ({ event_id, status: "PENDING" }). Wait briefly (at most half of
    // memory.external.timeoutMs, never over 2 s) so the link holds the memory ids; if the event is still
    // processing, link `evt:<event_id>` instead and resolve the ids when the fact is deleted.
    const resolveEvent = async (eventId, signal) => {
      if (typeof eventId !== 'string' || !eventId) return undefined;
      const budget = Math.min(2000, Math.floor((api.config?.memory?.external?.timeoutMs ?? 5000) / 2));
      let waited = 0;
      for (const ms of [250, 500, 1000]) {
        if (waited + ms > budget || signal?.aborted) break;
        await sleep(ms, signal);
        waited += ms;
        if (signal?.aborted) break;
        let ev;
        try {
          ev = await getEvent(eventId, signal);
        } catch {
          break; // the add itself worked: never fail (and re-add) because the status poll did
        }
        if (ev?.status === 'SUCCEEDED') return idsOf(ev.results).join(',') || undefined;
        if (ev?.status === 'FAILED') throw new Error(`mem0 event ${eventId} failed: ${String(ev.error ?? 'unknown error').slice(0, 200)}`);
      }
      return `evt:${eventId}`;
    };
    // Ids to delete for a linked external id: "id", "id1,id2" (one add, several memories) or "evt:<event_id>".
    const idsForDelete = async (externalId, signal) => {
      if (!externalId.startsWith('evt:')) return externalId.split(',').filter(Boolean);
      const eventId = externalId.slice(4);
      const ev = await getEvent(eventId, signal);
      if (!ev || ev.status === 'FAILED') return [];
      if (ev.status !== 'SUCCEEDED') throw new Error(`mem0 event ${eventId} is still ${String(ev.status ?? 'processing').toLowerCase()}; the delete is retried later`);
      return idsOf(ev.results);
    };

    api.registerMemoryProvider({
      name: 'mem0',
      async remember(userId, content, meta = {}) {
        const metadata = { source: 'mercury', ...(meta.kind ? { kind: meta.kind } : {}), ...(meta.factId ? { mercury_fact: meta.factId } : {}) };
        const r = await add(userId, [{ role: 'user', content }], { metadata, infer }, meta.signal);
        if (platform) return resolveEvent(r?.event_id, meta.signal);
        return idsOf(r?.results).join(',') || undefined;
      },
      async recall(userId, query, k, opts = {}) {
        const hits = await search(userId, query, k, opts.signal);
        return hits.map((h) => ({
          id: h.id,
          content: h.memory,
          ...(typeof h.score === 'number' ? { score: h.score } : {}),
          ...(typeof h.created_at === 'string' ? { createdAt: h.created_at } : {}),
        }));
      },
      async forget(userId, idOrText, opts = {}) {
        needKey();
        if (opts.match === 'text') {
          const needle = idOrText.toLowerCase();
          for (const h of await search(userId, idOrText, 50, opts.signal)) {
            if (h.memory.toLowerCase().includes(needle)) await del(h.id, opts.signal);
          }
          return;
        }
        for (const id of await idsForDelete(idOrText, opts.signal)) await del(id, opts.signal);
      },
      async health() {
        if (platform) {
          if (!key) return { ok: false, detail: 'mem0 platform: MEM0_API_KEY is not set' };
          const r = await http.request('GET', '/v1/ping/');
          return { ok: r?.status === 'ok', detail: `mem0 platform at ${http.baseUrl}` };
        }
        await http.request('GET', '/memories', { query: { user_id: 'mercury-health-check', top_k: 1 } });
        return { ok: true, detail: `mem0 server at ${http.baseUrl}` };
      },
      // Turns are always sent with infer: true so Mem0 extracts the facts worth keeping.
      async syncTurn(userId, sessionId, messages, opts = {}) {
        await add(userId, messages, { metadata: { source: 'mercury', kind: 'turn', session: sessionId }, infer: true }, opts.signal);
      },
    });
  },
};
