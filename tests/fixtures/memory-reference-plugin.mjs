// Reference memory provider plugin (tests only) for the conformance kit: a minimal REST API reached
// through api.createHttpClient, plus one plugin tool that asks for approval by default (yellow).
const env = globalThis.process.env;

export default {
  name: 'memory-reference',
  version: '1.0.0',
  setup(api) {
    if (typeof api.createHttpClient !== 'function') throw new Error('memory-reference needs api.createHttpClient');
    const http = api.createHttpClient({ name: 'reference', baseUrl: env.REF_MEMORY_URL ?? '', headers: { authorization: `Bearer ${env.REF_MEMORY_KEY ?? ''}` } });
    api.registerMemoryProvider({
      name: 'reference',
      async remember(userId, content, meta = {}) {
        const r = await http.request('POST', '/items', { body: { user: userId, text: content }, signal: meta.signal });
        return r?.id;
      },
      async recall(userId, query, k, opts = {}) {
        const r = await http.request('POST', '/search', { body: { user: userId, q: query, limit: k }, signal: opts.signal });
        return (r?.items ?? []).map((i) => ({ id: i.id, content: i.text, score: i.score }));
      },
      async forget(userId, idOrText, opts = {}) {
        if (opts.match === 'text') await http.request('POST', '/forget', { body: { user: userId, text: idOrText }, signal: opts.signal });
        else await http.request('DELETE', `/items/${encodeURIComponent(idOrText)}`, { query: { user: userId }, signal: opts.signal, allowStatus: [404] });
      },
      async health() {
        const r = await http.request('GET', '/health');
        return { ok: r?.status === 'ok', detail: `reference ${r?.status ?? 'unknown'}` };
      },
      async syncTurn(userId, sessionId, messages, opts = {}) {
        await http.request('POST', '/turns', { body: { user: userId, session: sessionId, messages }, signal: opts.signal });
      },
    });
    api.registerTool({
      name: 'reference_reflect',
      description: 'Reference plugin tool that asks for approval by default.',
      toolset: 'memory',
      risk: 'moderate',
      defaultState: 'yellow',
      source: 'plugin:memory-reference',
      parameters: { type: 'object', properties: { query: { type: 'string' } }, required: ['query'] },
      async execute(args) {
        return { content: `reflected: ${args.query}` };
      },
    });
  },
};
