#!/usr/bin/env node
/**
 * Press "Update to vX" in Settings like a person does, and prove that the new version runs afterwards.
 * Used by .github/workflows/install-smoke.yml (job "panel") on Linux and on a real Mac.
 *
 *   node scripts/panel-update-check.mjs --url http://localhost:3999 --from 5.20.0 --to 5.20.1 \
 *        --browser webkit --shots /tmp/shots
 *
 * Login:      env PANEL_USER and PANEL_PASS.
 * Playwright: resolved from the directory in env PLAYWRIGHT_DIR (default: the current directory); it is
 *             not a dependency of Mercury.
 * Exit code:  0 only when /health reports --to, a new process answers and the page shows --to.
 */
/* global fetch, AbortSignal, location, document */
import { createRequire } from 'node:module';
import { mkdirSync } from 'node:fs';
import { join, resolve } from 'node:path';

const arg = (name, fallback) => {
  const i = process.argv.indexOf(`--${name}`);
  return i > 0 ? process.argv[i + 1] : fallback;
};
const url = arg('url', 'http://localhost:3000');
const from = arg('from');
const to = arg('to');
const shots = arg('shots', 'panel-update-shots');
const timeoutMs = Number(arg('timeout', '300')) * 1000;
const { PANEL_USER: user, PANEL_PASS: pass } = process.env;
const log = (...a) => console.log(...a);
const fail = (why) => {
  console.error(`FAILED: ${why}`);
  process.exit(1);
};
if (!from || !to || !user || !pass) fail('usage: PANEL_USER=.. PANEL_PASS=.. panel-update-check.mjs --url U --from A --to B');

const health = async () => {
  try {
    return (await (await fetch(`${url}/health`, { signal: AbortSignal.timeout(2000) })).json()).version ?? 'no version';
  } catch {
    return 'down';
  }
};

mkdirSync(shots, { recursive: true });
const require = createRequire(join(resolve(process.env.PLAYWRIGHT_DIR ?? '.'), 'package.json'));
const engine = require('playwright')[arg('browser', 'chromium')];
if ((await health()) !== from) fail(`the server at ${url} does not run ${from} but ${await health()}`);

const browser = await engine.launch();
const page = await browser.newPage({ viewport: { width: 1200, height: 900 } });
// Versions before 5.21.0 ask with the browser's own dialog, later ones with a dialog in the page.
page.on('dialog', (d) => { log(`dialog: ${d.message()}`); void d.accept(); });
await page.goto(url);
await page.locator('input[type=password]').first().waitFor({ state: 'visible', timeout: 20_000 });
await page.locator('input:visible').first().fill(user);
await page.locator('input[type=password]:visible').first().fill(pass);
await page.keyboard.press('Enter');
await page.waitForTimeout(2500);
const button = page.getByRole('button', { name: `Update to v${to}` });
// The lookup of the newest version can fail or lag for a while (a request limit on a shared address, a
// registry that still names the previous release). A person opens Settings again; so does this script.
let found = false;
for (let i = 1; i <= 12 && !found; i++) {
  await page.evaluate(() => { location.hash = '#settings'; });
  found = await button.waitFor({ state: 'visible', timeout: 15_000 }).then(() => true, () => false);
  if (found) break;
  const line = await page.evaluate(() => [...document.querySelectorAll('p.small')].map((e) => e.textContent ?? '').find((x) => x.includes('Latest')) ?? 'no version line');
  log(`try ${i}: no button yet (${line})`);
  await page.waitForTimeout(15_000);
  await page.reload();
  await page.waitForTimeout(2500);
}
if (!found) {
  await page.screenshot({ path: join(shots, 'no-button.png') });
  fail(`Settings has no button "Update to v${to}"`);
}
await button.scrollIntoViewIfNeeded();
await page.screenshot({ path: join(shots, '1-before.png') });
// Everything already on the page is explanation; only lines that appear after the click are progress.
const lines = () => page.evaluate(() => [...document.querySelectorAll('p.small')].map((e) => e.textContent ?? '').filter(Boolean));
const before = new Set(await lines());
await button.click();
const start = Date.now();
await page.waitForTimeout(500);
const ok = page.locator('dialog button.primary:visible, .modal button.primary:visible');
if (await ok.count()) { log(`dialog in the page: ${await ok.first().innerText()}`); await ok.first().click(); }

let seen = '';
let line = '';
let done = false;
while (Date.now() - start < timeoutMs && !done) {
  const v = await health();
  const at = `${((Date.now() - start) / 1000).toFixed(1)} s`;
  if (v !== seen) { log(`${at}  server: ${v}`); seen = v; }
  const now = (await lines().catch(() => ['(page is reloading)'])).filter((x) => !before.has(x)).at(-1) ?? '';
  if (now !== line) { log(`${at}  panel:  ${now}`); line = now; }
  if (/failed|could not start/i.test(now)) { await page.screenshot({ path: join(shots, 'failed.png') }); fail(now); }
  done = v === to;
  await page.waitForTimeout(500);
}
if (!done) { await page.screenshot({ path: join(shots, 'timeout.png') }); fail(`the server never answered with ${to} (last: ${seen})`); }

// The page reloads itself once the new version answers; afterwards Settings must name the new version.
await page.waitForTimeout(8000);
await page.evaluate(() => { location.hash = '#settings'; });
await page.waitForTimeout(3000);
const text = await page.evaluate(() => document.body.innerText);
await page.screenshot({ path: join(shots, '2-after.png') });
await browser.close();
if (!text.includes(to)) fail(`the page does not show ${to} after the update`);
if ((await health()) !== to) fail(`the server is at ${await health()} after the page was reloaded`);
log(`PASSED: ${from} -> ${to} with the button in Settings, ${((Date.now() - start) / 1000).toFixed(0)} s including the reload`);
