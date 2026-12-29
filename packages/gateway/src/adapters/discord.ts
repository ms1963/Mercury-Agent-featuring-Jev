/**
 * Discord adapter.
 * Inbound: HTTP interactions endpoint (`/webhooks/<name>`), verified with the
 * application's Ed25519 public key. Slash command `/ask text:<...>` is turned into
 * a message and acknowledged with a deferred response ("... is thinking").
 * Outbound (v5.15.1): the first reply to a fresh interaction edits that deferred
 * response through the interaction webhook (`PATCH /webhooks/{app}/{token}/messages/@original`),
 * further chunks or replies within the token lifetime are follow-ups. This works in
 * servers, in the bot's DMs and for user-installed apps, and it removes the
 * "thinking" placeholder that used to stay until Discord gave up. Without a fresh
 * interaction (proactive messages, answers after ~14 minutes) the adapter falls back to
 * REST `POST /channels/{id}/messages` with the bot token, which needs the bot in that
 * server with Send Messages. Chunks are 2000 characters; mentions in replies are
 * disabled (`allowed_mentions.parse = []`), so model output cannot ping @everyone.
 * Failed Discord calls throw with the API's error text instead of being dropped.
 * On start the adapter checks token and public key and registers `/ask` when it is missing.
 * (A persistent Gateway websocket for reading all channel messages is not
 * implemented — see STATUS.md.)
 * Config: token (DISCORD_BOT_TOKEN), publicKey (DISCORD_PUBLIC_KEY), apiBase.
 */
import { createPublicKey, verify } from 'node:crypto';
import { AdapterError, BaseAdapter, chunkText, refusalText } from '../base.js';
import type { OutboundMessage, WebhookRequest, WebhookResponse } from '../types.js';

/** Verify a Discord interaction signature (Ed25519 over timestamp + body). */
export function verifyDiscordSignature(publicKeyHex: string, body: string, signatureHex?: string, timestamp?: string): boolean {
  if (!signatureHex || !timestamp) return false;
  try {
    // Wrap the raw 32-byte key in a SPKI DER header so node:crypto accepts it.
    const der = Buffer.concat([Buffer.from('302a300506032b6570032100', 'hex'), Buffer.from(publicKeyHex, 'hex')]);
    const key = createPublicKey({ key: der, format: 'der', type: 'spki' });
    return verify(null, Buffer.from(timestamp + body), key, Buffer.from(signatureHex, 'hex'));
  } catch {
    return false;
  }
}

interface Interaction {
  type: number;
  application_id?: string;
  token?: string;
  channel_id?: string;
  member?: { user: { id: string; username: string } };
  user?: { id: string; username: string };
  data?: { name: string; options?: Array<{ name: string; value: string }> };
}

/** A deferred interaction whose token can still carry the answer. */
interface PendingInteraction {
  appId: string;
  token: string;
  at: number;
  /** True once the deferred "thinking" response has been replaced. */
  answered: boolean;
}

/** Discord interaction tokens live 15 minutes; stop using them a little earlier. */
const INTERACTION_TTL_MS = 14 * 60_000;
/** The edit can race Discord processing our deferred ACK; retry briefly on 404. */
const EDIT_RETRIES = 3;
const EDIT_RETRY_DELAY_MS = 500;

interface Application {
  id?: string;
  name?: string;
  verify_key?: string;
  interactions_endpoint_url?: string | null;
}

/** `/ask text:<...>` in servers, in the bot's direct messages and for people who added the bot to their account. */
const ASK_COMMAND = {
  name: 'ask',
  type: 1,
  description: 'Ask Mercury a question',
  options: [{ type: 3, name: 'text', description: 'Your question or task', required: true }],
  integration_types: [0, 1],
  contexts: [0, 1, 2],
};

export class DiscordAdapter extends BaseAdapter {
  readonly type = 'discord';
  override readonly canApprove = true;
  /** Latest deferred interaction per channel id. */
  private readonly interactions = new Map<string, PendingInteraction>();
  /** The last message of each chat that is still on its way. */
  private readonly sending = new Map<string, Promise<void>>();

  private get api(): string {
    return this.opt('apiBase') ?? 'https://discord.com/api/v10';
  }

  /** Discord hands over nothing but the command `/ask`. */
  override typed(command: string): string {
    return `/ask ${command}`;
  }

  protected override async connect(): Promise<void> {
    this.need('token', 'DISCORD_BOT_TOKEN');
    const publicKey = this.need('publicKey', 'DISCORD_PUBLIC_KEY');
    this.state.detail = 'interactions webhook + REST';
    try {
      const app = await this.ask<Application>('GET', '/applications/@me');
      if (app.verify_key && app.verify_key !== publicKey.toLowerCase()) {
        throw new AdapterError('discord: the public key belongs to another application than the bot token. Copy both from the same application in the Discord Developer Portal', 'public-key');
      }
      if (app.name) this.state.account = app.name;
      if (!app.interactions_endpoint_url) {
        const address = this.deps.publicUrl ? `${this.deps.publicUrl.replace(/\/$/, '')}/webhooks/${this.name}` : `https://<your server>/webhooks/${this.name}`;
        this.state.detail = `not reachable for Discord yet: enter ${address} as Interactions Endpoint URL in the Developer Portal`;
      }
      if (app.id) await this.registerAsk(app.id);
    } catch (err) {
      // A wrong token or key can never work. Anything else (Discord is down, no network) may pass, and questions still come in.
      if (err instanceof AdapterError && err.code !== 'api') throw err;
      this.deps.logger.warn('discord: the bot account could not be checked', { error: this.safeError(err) });
    }
  }

  /** Discord shows a slash command only after it was registered; an existing `/ask` is left as it is. */
  private async registerAsk(appId: string): Promise<void> {
    const known = await this.ask<Array<{ name?: string }>>('GET', `/applications/${appId}/commands`);
    if (!Array.isArray(known) || known.some((c) => c.name === 'ask')) return;
    await this.ask('POST', `/applications/${appId}/commands`, ASK_COMMAND);
    this.deps.logger.info('discord: registered the command /ask');
  }

  /** A call about the application itself, with the bot token. */
  private async ask<T>(method: string, path: string, body?: object): Promise<T> {
    const res = await this.deps.transport.request(`${this.api}${path}`, {
      method,
      headers: { authorization: `Bot ${this.need('token', 'DISCORD_BOT_TOKEN')}`, 'content-type': 'application/json' },
      ...(body ? { body: JSON.stringify(body) } : {}),
      timeoutMs: 15_000,
    });
    if (res.ok) return res.json<T>();
    const reason = refusalText(await res.text().catch(() => ''));
    throw new AdapterError(res.status === 401 ? 'discord: the bot token was not accepted (HTTP 401)' : `discord: HTTP ${res.status}${reason ? ` (${reason})` : ''}`, res.status === 401 ? 'unauthorized' : 'api');
  }

  async handleWebhook(req: WebhookRequest): Promise<WebhookResponse> {
    const key = this.opt('publicKey', 'DISCORD_PUBLIC_KEY');
    if (!key || !verifyDiscordSignature(key, req.body, req.headers['x-signature-ed25519'], req.headers['x-signature-timestamp'])) {
      return { status: 401, body: 'invalid signature' };
    }
    const it = JSON.parse(req.body) as Interaction;
    if (it.type === 1) return { status: 200, body: { type: 1 } }; // PING
    const user = it.member?.user ?? it.user;
    const text = it.data?.options?.map((o) => o.value).join(' ') ?? '';
    if (user && it.channel_id) {
      if (it.application_id && it.token) {
        this.pruneInteractions();
        this.interactions.set(it.channel_id, { appId: it.application_id, token: it.token, at: Date.now(), answered: false });
      }
      void this.receive({ userId: user.id, chatId: it.channel_id, text, displayName: user.username });
    }
    // Deferred acknowledgement: the answer replaces it through the interaction webhook.
    return { status: 200, body: { type: 5 } };
  }

  /**
   * One message of a chat after the other: "Request approved." and the answer of the run it releases come almost
   * together, and both would replace the same deferred response, so the later one would wipe out the other.
   */
  async send(out: OutboundMessage): Promise<void> {
    const next = (this.sending.get(out.chatId) ?? Promise.resolve()).catch(() => undefined).then(() => this.sendNow(out));
    this.sending.set(out.chatId, next);
    try {
      await next;
    } finally {
      if (this.sending.get(out.chatId) === next) this.sending.delete(out.chatId);
    }
  }

  private async sendNow(out: OutboundMessage): Promise<void> {
    const chunks = chunkText(out.text, 2000);
    const pending = this.freshInteraction(out.chatId);
    for (const content of chunks) {
      const payload = JSON.stringify({ content, allowed_mentions: { parse: [] } });
      if (pending && !pending.answered) {
        await this.editOriginal(pending, payload);
        pending.answered = true;
      } else if (pending) {
        await this.call(`${this.api}/webhooks/${pending.appId}/${pending.token}`, 'POST', payload, false);
      } else {
        await this.call(`${this.api}/channels/${out.chatId}/messages`, 'POST', payload, true);
      }
    }
  }

  /** Replace the deferred "thinking" response; retry while Discord has not registered the ACK yet. */
  private async editOriginal(p: PendingInteraction, payload: string): Promise<void> {
    const url = `${this.api}/webhooks/${p.appId}/${p.token}/messages/@original`;
    for (let attempt = 1; ; attempt++) {
      try {
        await this.call(url, 'PATCH', payload, false);
        return;
      } catch (err) {
        if (attempt >= EDIT_RETRIES || !/\b404\b/.test(String(err))) throw err;
        await new Promise((r) => setTimeout(r, EDIT_RETRY_DELAY_MS * attempt));
      }
    }
  }

  private async call(url: string, method: string, body: string, withBotToken: boolean): Promise<void> {
    const headers: Record<string, string> = { 'content-type': 'application/json' };
    // Interaction webhooks are authorised by the token in the URL; channel messages need the bot token.
    if (withBotToken) headers.authorization = `Bot ${this.need('token', 'DISCORD_BOT_TOKEN')}`;
    await this.post(url, { method, headers, body });
  }

  private freshInteraction(chatId: string): PendingInteraction | undefined {
    const p = this.interactions.get(chatId);
    if (!p) return undefined;
    if (Date.now() - p.at > INTERACTION_TTL_MS) {
      this.interactions.delete(chatId);
      return undefined;
    }
    return p;
  }

  private pruneInteractions(): void {
    const now = Date.now();
    for (const [k, p] of this.interactions) if (now - p.at > INTERACTION_TTL_MS) this.interactions.delete(k);
  }
}
