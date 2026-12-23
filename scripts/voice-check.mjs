#!/usr/bin/env node
/**
 * Prove that Mercury's own voice (GAPS §2bz) works on this kind of computer without any provider: let a
 * running server speak a sentence, give the sound back to it and compare what it writes down.
 * Used by .github/workflows/install-smoke.yml (job "fresh") on Linux, macOS and Windows.
 *
 *   PANEL_USER=.. PANEL_PASS=.. node scripts/voice-check.mjs --url http://localhost:3998 --out /tmp/voice
 *
 * Needs `mercury voice install` first. Exit code 0 only when both languages come back in words.
 */
/* global fetch */
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const arg = (name, fallback) => {
  const i = process.argv.indexOf(`--${name}`);
  return i > 0 ? process.argv[i + 1] : fallback;
};
const url = arg('url', 'http://localhost:3000');
const out = arg('out', '');
const { PANEL_USER: username, PANEL_PASS: password } = process.env;

const sentences = {
  en: ['The weather is nice today, and the train leaves at noon.', ['weather', 'today', 'train', 'noon']],
  de: ['Das Wetter ist heute schön, und der Zug fährt am Mittag.', ['wetter', 'heute', 'zug', 'mittag']],
};
const call = async (path, init) => {
  const res = await fetch(url + path, init);
  if (!res.ok) throw new Error(`${path} answered ${res.status}: ${(await res.text()).slice(0, 300)}`);
  return res;
};
const json = { 'content-type': 'application/json' };
const { token } = await (await call('/api/auth/login', { method: 'POST', headers: json, body: JSON.stringify({ username, password }) })).json();
const auth = { authorization: `Bearer ${token}` };
const can = await (await call('/api/voice/options', { headers: auth })).json();
console.log(`speaks: ${can.tts?.provider}, listens: ${can.stt?.provider}, platform: ${process.platform}-${process.arch}`);
let bad = can.tts?.provider === 'local' && can.stt?.provider === 'local' ? 0 : 1;
if (bad) console.error('FAILED: without any key both must be Mercury\'s own voice');
if (out) mkdirSync(out, { recursive: true });
for (const [lang, [text, words]] of Object.entries(sentences)) {
  const t0 = Date.now();
  const spoken = await call('/api/voice/speak', { method: 'POST', headers: { ...auth, ...json }, body: JSON.stringify({ text }) });
  const type = spoken.headers.get('content-type') ?? 'audio/wav';
  const sound = Buffer.from(await spoken.arrayBuffer());
  const t1 = Date.now();
  if (out) writeFileSync(join(out, `${lang}.wav`), sound);
  const heard = (await (await call('/api/voice/transcribe', { method: 'POST', headers: { ...auth, 'content-type': type }, body: sound })).json()).text;
  const missing = words.filter((w) => !heard.toLowerCase().includes(w));
  if (missing.length) bad += 1;
  console.log(`${missing.length ? 'FAILED' : 'ok'} ${lang}: said "${text}" (${t1 - t0} ms, ${sound.length} bytes of ${type}), heard "${heard}" (${Date.now() - t1} ms)`);
}
process.exit(bad ? 1 : 0);
