/** Stand-ins for the tests of Mercury's own voice: a small download server, npm archives and a fake speech engine. */
import { createHash } from 'node:crypto';
import { mkdirSync, writeFileSync } from 'node:fs';
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { dirname, join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { gzipSync } from 'node:zlib';
import type { VoiceManifest } from '../packages/core/src/voice/local/manifest.js';

/** An npm-like archive. `type` '0' is a file, '2' a link. */
export function tgz(files: { name: string; data?: string; type?: string }[]): Buffer {
  const blocks = files.map(({ name, data = '', type = '0' }) => {
    const head = Buffer.alloc(512);
    head.write(name, 0, 100);
    head.write('0000644\0', 100);
    head.write(`${Buffer.byteLength(data).toString(8).padStart(11, '0')}\0`, 124);
    head.write(type, 156);
    if (type === '2') head.write('/etc/passwd', 157);
    head.write('ustar\0' + '00', 257);
    const body = Buffer.alloc(Math.ceil(Buffer.byteLength(data) / 512) * 512);
    body.write(data);
    return Buffer.concat([head, body]);
  });
  return gzipSync(Buffer.concat([...blocks, Buffer.alloc(1024)]));
}

export const PLATFORM = 'test-x64';
const sha = (kind: string, enc: 'hex' | 'base64', b: Buffer) => createHash(kind).update(b).digest(enc);

/** Everything the fake server has to offer, and the manifest that pins it. */
export function fakeVoice(): { manifest: VoiceManifest; files: Map<string, Buffer> } {
  const engine = tgz([{ name: 'package/index.js', data: 'module.exports = 1;' }]);
  const native = tgz([{ name: 'package/lib.node', data: 'native' }]);
  const model = Buffer.from('m'.repeat(200_000));
  const words = Buffer.from('w'.repeat(5000));
  const file = (name: string, b: Buffer) => ({ name, bytes: b.length, sha256: sha('sha256', 'hex', b) });
  return {
    manifest: {
      id: 'test-1',
      packages: [{ name: '@scope/engine', version: '1.0.0', bytes: engine.length, sha512: sha('sha512', 'base64', engine) }],
      native: { [PLATFORM]: { name: 'engine-native', version: '1.0.0', bytes: native.length, sha512: sha('sha512', 'base64', native) } },
      tts: { dir: 'speak', repo: 'someone/speak', files: [file('voice.onnx', model)] },
      stt: { dir: 'listen', repo: 'someone/listen', files: [file('words.txt', words)] },
    },
    files: new Map([
      ['/@scope/engine/-/engine-1.0.0.tgz', engine],
      ['/engine-native/-/engine-native-1.0.0.tgz', native],
      ['/someone/speak/resolve/main/voice.onnx', model],
      ['/someone/listen/resolve/main/words.txt', words],
    ]),
  };
}

/** A server on this computer. `special` may answer a request itself (return true). */
export async function downloadServer(files: Map<string, Buffer>, special?: (req: IncomingMessage, res: ServerResponse, body: Buffer | undefined) => boolean) {
  const seen: { url: string; range?: string }[] = [];
  const server = createServer((req, res) => {
    seen.push({ url: req.url!, range: req.headers.range });
    const body = files.get(req.url!);
    if (special?.(req, res, body)) return;
    if (!body) return void res.writeHead(404).end();
    const from = Number(/bytes=(\d+)-/.exec(req.headers.range ?? '')?.[1] ?? 0);
    res.writeHead(from ? 206 : 200).end(body.subarray(from));
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  return { url, seen, close: () => new Promise<void>((r) => { server.closeAllConnections(); server.close(() => r()); }) };
}

/**
 * The fake engine "speaks" by writing the job into the file and "listens" by reading the text back.
 * Special texts make it fail: "crash" ends the process, "error" answers with an error.
 */
export function fakeWorker(dir: string): URL {
  const path = join(dir, 'fake-worker.mjs');
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, `
import { readFileSync, writeFileSync } from 'node:fs';
process.on('message', ({ id, op, job }) => {
  if (job.text === 'crash') { console.error('native library: boom'); process.exit(134); }
  if (job.text === 'error') return process.send({ id, error: 'the engine says no' });
  if (op === 'speak') { writeFileSync(job.out, JSON.stringify({ ...job, pid: process.pid, env: Object.keys(process.env) })); return process.send({ id, result: { seconds: 1 } }); }
  let text = '';
  try { text = JSON.parse(readFileSync(job.path, 'utf8')).text; } catch { text = 'heard here'; }
  process.send({ id, result: { text, lang: 'en' } });
});
process.on('disconnect', () => process.exit(0));
`);
  return pathToFileURL(path);
}

/** Put a complete installation in place without downloading anything. */
export function placeVoice(dataDir: string, { manifest, files }: ReturnType<typeof fakeVoice>): void {
  const dir = join(dataDir, 'voice');
  const put = (path: string, data: Buffer | string) => { mkdirSync(dirname(path), { recursive: true }); writeFileSync(path, data); };
  put(join(dir, 'engine', 'node_modules', 'engine-native', 'lib.node'), 'native');
  put(join(dir, 'speak', 'voice.onnx'), files.get('/someone/speak/resolve/main/voice.onnx')!);
  put(join(dir, 'listen', 'words.txt'), files.get('/someone/listen/resolve/main/words.txt')!);
  put(join(dir, 'installed.json'), JSON.stringify({ id: manifest.id, platform: PLATFORM }));
}
