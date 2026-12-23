/**
 * Set up the Telegram bot in the web UI (v5.21.0): check a token, save it and switch the bot on without a
 * restart, or remove it again. Admin only. The token is written to config.yaml (mode 0600) and never
 * returned; the status says only where a token comes from.
 */
import { chmodSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import type { FastifyInstance } from 'fastify';
import { errorMessage, mercuryHome, readConfigFile, redactSecrets, setConfigValue, unsetConfigValue } from '@mercury/core';
import { checkTelegram, removeTelegramWebhook } from '@mercury/gateway';
import { HttpError, type Ctx } from '../http.js';

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => !!v && typeof v === 'object' && !Array.isArray(v);
const str = (v: unknown): string => (typeof v === 'string' ? v.trim() : '');

export function registerTelegramRoutes(app: FastifyInstance, { m, auth }: Ctx): void {
  const adapters = (): Record<string, Obj> => m.config.gateway.adapters;
  /** The adapter this card looks after: "telegram", or the first one of that type under another name. */
  const adapterName = (): string => (adapters().telegram ? 'telegram' : Object.keys(adapters()).find((n) => adapters()[n]!.type === 'telegram') ?? 'telegram');
  const savedToken = (): { value: string; source: 'config' | 'env' | 'none' } => {
    const own = str(adapters()[adapterName()]?.token);
    if (own) return { value: own, source: 'config' };
    const env = str(process.env.TELEGRAM_BOT_TOKEN);
    return env ? { value: env, source: 'env' } : { value: '', source: 'none' };
  };
  const apiBase = (): string | undefined => str(adapters()[adapterName()]?.apiBase) || undefined;
  const check = (token: string) => checkTelegram(m.gateway.transport, token, apiBase());

  const describe = (userId: string) => {
    const name = adapterName();
    const cfg = adapters()[name];
    const live = m.gateway.status().find((a) => a.name === name);
    return {
      name,
      configured: !!cfg,
      enabled: m.config.gateway.enabled && !!cfg && cfg.enabled !== false,
      token: savedToken().source,
      status: live?.status ?? { connected: false },
      pending: m.pairing.listPending().filter((p) => p.platform === name),
      linked: m.users.listIdentities(userId).filter((i) => i.platform === name),
      // Switching the gateway on starts these too, so the page can say so before the button is pressed.
      alsoStarts: m.config.gateway.enabled ? [] : Object.keys(adapters()).filter((n) => n !== name && adapters()[n]!.enabled !== false),
    };
  };

  // Two saves at once would start two pollers for one bot; do them one after the other.
  let queue: Promise<unknown> = Promise.resolve();
  const inTurn = <T>(fn: () => Promise<T>): Promise<T> => {
    const next = queue.then(fn, fn);
    queue = next.catch(() => undefined);
    return next;
  };

  app.get('/api/gateway/telegram', async (req) => describe(auth(req, 'gateway.manage').userId));

  // Checks the token typed in, or the saved one. Changes nothing and takes no messages from a running bot.
  app.post('/api/gateway/telegram/test', async (req) => {
    auth(req, 'gateway.manage');
    const token = str((req.body as Obj | undefined)?.token) || savedToken().value;
    if (!token) throw new HttpError(400, 'a bot token is required');
    return check(token);
  });

  // Save and switch on. Nothing is written unless Telegram accepts the token.
  app.post('/api/gateway/telegram', async (req) => {
    const p = auth(req, 'gateway.manage');
    const b = (req.body ?? {}) as { token?: unknown; removeWebhook?: unknown };
    return inTurn(async () => {
      const typed = str(b.token);
      const token = typed || savedToken().value;
      if (!token) throw new HttpError(400, 'a bot token is required');
      let test = await check(token);
      if (test.issues.some((i) => i.code === 'webhook')) {
        if (b.removeWebhook !== true) return { ok: false, needs: 'removeWebhook', test };
        try {
          await removeTelegramWebhook(m.gateway.transport, token, apiBase());
        } catch (err) {
          throw new HttpError(502, redactSecrets(errorMessage(err)).text);
        }
        test = await check(token);
      }
      if (test.status !== 'ok') return { ok: false, test };

      const name = adapterName();
      const file = m.configFile ?? join(mercuryHome(), 'config.yaml');
      const raw = existsSync(file) ? readConfigFile(file) : {};
      const gateway: Obj = isObj(raw.gateway) ? structuredClone(raw.gateway) : {};
      const list: Obj = isObj(gateway.adapters) ? gateway.adapters : {};
      const entry = (cur: unknown): Obj => ({ ...(isObj(cur) ? cur : {}), type: 'telegram', enabled: true, ...(typed ? { token: typed } : {}) });
      list[name] = entry(list[name]);
      const written = setConfigValue('gateway', { ...gateway, enabled: true, adapters: list }, m.configFile);
      if (str((list[name] as Obj).token)) {
        try {
          chmodSync(written, 0o600);
        } catch {
          /* best-effort on platforms without POSIX permissions */
        }
      }

      const alsoStarted = describe(p.userId).alsoStarts;
      const cfg = entry(adapters()[name]);
      adapters()[name] = cfg;
      m.config.gateway.enabled = true;
      let error: string | undefined;
      await m.gateway.remove(name);
      if (m.gateway.running) await m.gateway.add(name, cfg).catch((err: unknown) => void (error = redactSecrets(errorMessage(err)).text));
      else await m.gateway.start();
      const status = describe(p.userId);
      error ??= status.status.connected ? undefined : status.status.error;
      m.audit.record(p.userId, 'gateway.telegram.save', name, { bot: test.bot?.username, newToken: !!typed, started: !error });
      return { ok: true, started: !error, error, alsoStarted, test, ...status };
    });
  });

  // Stop the bot and forget its token. Linked Telegram accounts stay linked.
  app.delete('/api/gateway/telegram', async (req) => {
    const p = auth(req, 'gateway.manage');
    return inTurn(async () => {
      const name = adapterName();
      await m.gateway.remove(name);
      unsetConfigValue(`gateway.adapters.${name}`, m.configFile);
      delete adapters()[name];
      m.audit.record(p.userId, 'gateway.telegram.remove', name);
      return { ok: true, ...describe(p.userId) };
    });
  });
}
