/**
 * A language server for tests, for files that end in .toy: `def name` defines a name, a word that is the same
 * uses it, `BAD` is an error. Writes to the file named as the first argument what it was asked.
 */
/* global process, Buffer */
import { appendFileSync } from 'node:fs';

const [, , log, how = ''] = process.argv;
const note = (s) => appendFileSync(log, `${s}\n`);
note(`start ${process.cwd()} secret=${process.env.TOY_SECRET ?? ''}`);
if (how === 'broken') {
  process.stderr.write('no license found\n');
  process.exit(3);
}
const docs = new Map();
const send = (m) => {
  const body = Buffer.from(JSON.stringify({ jsonrpc: '2.0', ...m }));
  process.stdout.write(`Content-Length: ${body.length}\r\n\r\n`);
  process.stdout.write(body);
};
const words = (text, name) => text.split('\n').flatMap((l, line) => [...l.matchAll(/\w+/g)].filter((w) => w[0] === name).map((w) => ({ start: { line, character: w.index }, end: { line, character: w.index + name.length } })));
const wordAt = ({ textDocument, position }) => {
  const l = docs.get(textDocument.uri)?.split('\n')[position.line] ?? '';
  return [...l.matchAll(/\w+/g)].find((w) => w.index <= position.character && position.character <= w.index + w[0].length)?.[0] ?? '';
};
const defines = (text, r) => /def $/.test(text.split('\n')[r.start.line].slice(0, r.start.character));
const everywhere = (name, want = () => true) => [...docs].flatMap(([uri, text]) => words(text, name).filter((r) => want(text, r)).map((range) => ({ uri, range })));
const check = (uri) => {
  const diagnostics = words(docs.get(uri), 'BAD').map((range) => ({ range, severity: 1, code: 'T1', message: 'this is bad' }));
  send({ method: 'textDocument/publishDiagnostics', params: { uri, diagnostics } });
};
const answers = {
  initialize: () => ({ capabilities: { textDocumentSync: 1, renameProvider: true, workspaceSymbolProvider: true, callHierarchyProvider: false } }),
  shutdown: () => null,
  'textDocument/definition': (p) => everywhere(wordAt(p), defines),
  'textDocument/references': (p) => everywhere(wordAt(p)),
  'textDocument/hover': (p) => ({ contents: { kind: 'plaintext', value: `toy ${wordAt(p)}` } }),
  'textDocument/typeDefinition': () => [],
  'textDocument/implementation': () => [],
  'textDocument/documentSymbol': (p) => everywhere2(p.textDocument.uri),
  'workspace/symbol': ({ query }) => [...docs.keys()].flatMap((uri) => everywhere2(uri).filter((s) => s.name.includes(query)).map((s) => ({ name: s.name, kind: s.kind, location: { uri, range: s.range } }))),
  'textDocument/rename': (p) => {
    if (p.newName === 'refused') throw new Error('this name is reserved');
    const changes = {};
    for (const { uri, range } of everywhere(wordAt(p))) (changes[uri] ??= []).push({ range, newText: p.newName });
    // What a server should never ask for.
    if (p.newName === 'outside') changes['file:///etc/hosts'] = [{ range: { start: { line: 0, character: 0 }, end: { line: 0, character: 0 } }, newText: 'x' }];
    return { changes };
  },
};
function everywhere2(uri) {
  return docs.get(uri).split('\n').flatMap((l, line) => [...l.matchAll(/def (\w+)/g)].map((m) => ({ name: m[1], kind: 12, range: { start: { line, character: m.index }, end: { line, character: l.length } }, selectionRange: { start: { line, character: m.index + 4 }, end: { line, character: m.index + 4 + m[1].length } } })));
}
const tell = (uri, text) => {
  docs.set(uri, text);
  check(uri);
};
let buffer = Buffer.alloc(0);
process.stdin.on('data', (d) => {
  buffer = Buffer.concat([buffer, d]);
  for (;;) {
    const head = buffer.indexOf('\r\n\r\n');
    if (head < 0) return;
    const length = Number(/Content-Length: (\d+)/i.exec(buffer.subarray(0, head).toString())[1]);
    if (buffer.length < head + 4 + length) return;
    const m = JSON.parse(buffer.subarray(head + 4, head + 4 + length).toString());
    buffer = buffer.subarray(head + 4 + length);
    const p = m.params;
    if (m.method === 'textDocument/didOpen') tell(p.textDocument.uri, p.textDocument.text);
    else if (m.method === 'textDocument/didChange') tell(p.textDocument.uri, p.contentChanges.at(-1).text);
    else if (m.method === 'textDocument/didClose') docs.delete(p.textDocument.uri);
    else if (m.method === 'exit') process.exit(0);
    if (m.id === undefined) continue;
    note(m.method);
    if (how === 'dies' && m.method === 'textDocument/references') process.exit(5);
    try {
      if (!answers[m.method]) send({ id: m.id, error: { code: -32601, message: 'unknown' } });
      else send({ id: m.id, result: answers[m.method](p) });
    } catch (e) {
      send({ id: m.id, error: { code: -32600, message: e.message } });
    }
  }
});
