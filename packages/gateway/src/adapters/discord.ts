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
 * (A persistent Gateway websocket for reading all channel messages is not
 * implemented — see STATUS.md.)
 * Config: token (DISCORD_BOT_TOKEN), publicKey (DISCORD_PUBLIC_KEY), apiBase.
 */
import { createPublicKey, verify } from 'node:crypto';
import { BaseAdapter, chunkText } from '../base.js';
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

export class DiscordAdapter extends BaseAdapter {
  readonly type = 'discord';
  /** Latest deferred interaction per channel id. */
  private readonly interactions = new Map<string, PendingInteraction>();

  private get api(): string {
    return this.opt('apiBase') ?? 'https://discord.com/api/v10';
  }

  protected override async connect(): Promise<void> {
    this.need('token', 'DISCORD_BOT_TOKEN');
    this.state.detail = 'interactions webhook + REST';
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

  async send(out: OutboundMessage): Promise<void> {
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
    const res = await this.deps.transport.request(url, { method, headers, body });
    if (!res.ok) {
      const detail = (await res.text().catch(() => '')).slice(0, 300);
      throw new Error(`discord ${method} ${res.status}: ${detail || 'request failed'}`);
    }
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
