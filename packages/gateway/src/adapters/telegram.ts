/**
 * Telegram Bot API adapter. Inbound: long polling via getUpdates (no public URL
 * needed). Outbound: sendMessage (4096-char chunks). Voice memos and photos are
 * downloaded through getFile and handed to the gateway as attachments.
 * Config: token (or TELEGRAM_BOT_TOKEN), apiBase (optional, for tests/proxies).
 */
import { redactSecrets } from '@mercury/core';
import { AdapterError, BaseAdapter, chunkText } from '../base.js';
import type { HttpResponse, HttpTransport, InboundAttachment, OutboundMessage } from '../types.js';

const API = 'https://api.telegram.org';

/** Telegram answers errors with `{ ok: false, description }`; turn them into a reason a UI can explain. */
function apiError(method: string, status: number, description = ''): AdapterError {
  const code = status === 401 || status === 404 ? 'unauthorized' : status === 409 ? (/webhook/i.test(description) ? 'webhook' : 'conflict') : 'api';
  return new AdapterError(`telegram ${method} failed: HTTP ${status}${description ? ` ${description}` : ''}`, code);
}

/** Read a Bot API answer; throws when Telegram refused the call. */
async function apiResult<T>(method: string, res: HttpResponse): Promise<T> {
  const data = await res.json<{ ok?: boolean; result?: T; description?: string }>().catch(() => undefined);
  if (!res.ok || data?.ok === false) throw apiError(method, res.status, data?.description);
  return data?.result as T;
}

export interface TelegramCheck {
  /** ok = ready, warning = the token works but something needs attention, error = it cannot work. */
  status: 'ok' | 'warning' | 'error';
  bot?: { id: string; username?: string; name?: string };
  issues: Array<{ code: 'format' | 'unauthorized' | 'webhook' | 'network' | 'api'; detail?: string }>;
  latencyMs: number;
  testedAt: string;
}

/**
 * Check a bot token without disturbing anything: getMe (is it valid, whose is it) and getWebhookInfo (does
 * another program receive its messages). It never calls getUpdates, which would take messages away from a
 * running bot. The token never appears in the result.
 */
export async function checkTelegram(transport: HttpTransport, token: string, apiBase = API): Promise<TelegramCheck> {
  const started = Date.now();
  const done = (status: TelegramCheck['status'], issues: TelegramCheck['issues'], bot?: TelegramCheck['bot']): TelegramCheck => ({ status, bot, issues, latencyMs: Date.now() - started, testedAt: new Date().toISOString() });
  if (!/^\d{5,}:[A-Za-z0-9_-]{20,}$/.test(token)) return done('error', [{ code: 'format' }]);
  const base = `${apiBase}/bot${token}`;
  let bot: TelegramCheck['bot'];
  try {
    const me = await apiResult<{ id: number; username?: string; first_name?: string }>('getMe', await transport.request(`${base}/getMe`, { timeoutMs: 15_000 }));
    bot = { id: String(me.id), username: me.username, name: me.first_name };
    const hook = await apiResult<{ url?: string } | undefined>('getWebhookInfo', await transport.request(`${base}/getWebhookInfo`, { timeoutMs: 15_000 }));
    return hook?.url ? done('warning', [{ code: 'webhook' }], bot) : done('ok', [], bot);
  } catch (err) {
    const code = err instanceof AdapterError ? (err.code as 'unauthorized' | 'api') : 'network';
    const cause = (err as { cause?: { code?: string } }).cause?.code;
    const detail = redactSecrets(`${(err as Error).message ?? err}${cause ? ` (${cause})` : ''}`.split(token).join('[REDACTED]')).text;
    return done(bot ? 'warning' : 'error', [{ code, detail }], bot);
  }
}

/** Remove a webhook that another program registered, so that this Mercury can receive the messages. */
export async function removeTelegramWebhook(transport: HttpTransport, token: string, apiBase = API): Promise<void> {
  await apiResult('deleteWebhook', await transport.request(`${apiBase}/bot${token}/deleteWebhook`, { method: 'POST', timeoutMs: 15_000 }));
}

interface TgFile {
  file_id: string;
  mime_type?: string;
  file_name?: string;
}
interface TgMessage {
  message_id: number;
  chat: { id: number; type: string };
  from?: { id: number; username?: string; first_name?: string };
  text?: string;
  caption?: string;
  voice?: TgFile;
  audio?: TgFile;
  document?: TgFile;
  photo?: TgFile[];
  entities?: Array<{ type: string }>;
}
interface TgUpdate {
  update_id: number;
  message?: TgMessage;
}

export class TelegramAdapter extends BaseAdapter {
  readonly type = 'telegram';
  private offset = 0;
  /** Messages being answered, one chain per chat. */
  private chats = new Map<string, Promise<void>>();

  private get api(): string {
    return `${this.opt('apiBase') ?? API}/bot${this.need('token', 'TELEGRAM_BOT_TOKEN')}`;
  }

  protected override async connect(): Promise<void> {
    const me = await apiResult<{ username?: string } | undefined>('getMe', await this.deps.transport.request(`${this.api}/getMe`));
    this.state.detail = 'long polling';
    this.state.account = me?.username ? `@${me.username}` : undefined;
    this.poll((signal) => this.pollOnce(signal, (m) => this.dispatch(m)));
  }

  /**
   * Answer a message without holding up the next poll. One chat stays in order, but /approve and /deny
   * go ahead: the turn in front of them may be waiting for exactly that answer.
   */
  private dispatch(m: TgMessage): Promise<void> {
    const run = (): Promise<void> => this.handle(m).catch((err: unknown) => this.deps.logger.warn(`${this.name} message failed`, { error: this.safeError(err) }));
    if (/^\/(approve|deny)\b/i.test((m.text ?? '').trim())) {
      void run();
      return Promise.resolve();
    }
    const chat = String(m.chat.id);
    const next = (this.chats.get(chat) ?? Promise.resolve()).then(run);
    this.chats.set(chat, next);
    void next.then(() => {
      if (this.chats.get(chat) === next) this.chats.delete(chat);
    });
    return Promise.resolve();
  }

  /** Fetch one batch of updates (exposed for tests, which wait for the answers). */
  async pollOnce(signal?: AbortSignal, take: (m: TgMessage) => Promise<void> = (m) => this.handle(m)): Promise<void> {
    const res = await this.deps.transport.request(`${this.api}/getUpdates?timeout=25&offset=${this.offset}`, { signal, timeoutMs: 35_000 });
    for (const u of (await apiResult<TgUpdate[] | undefined>('getUpdates', res)) ?? []) {
      this.offset = u.update_id + 1;
      if (u.message) await take(u.message);
    }
  }

  private async handle(m: TgMessage): Promise<void> {
    const attachments: InboundAttachment[] = [];
    const file = m.voice ?? m.audio ?? m.document ?? m.photo?.at(-1);
    if (file) {
      const data = await this.download(file.file_id).catch(() => undefined);
      const voice = Boolean(m.voice);
      attachments.push({ name: file.file_name ?? (voice ? 'voice.ogg' : m.photo ? 'photo.jpg' : 'file'), mime: file.mime_type ?? (voice ? 'audio/ogg' : m.photo ? 'image/jpeg' : undefined), data, voice });
    }
    const isGroup = m.chat.type !== 'private';
    await this.receive({
      userId: String(m.from?.id ?? m.chat.id),
      chatId: String(m.chat.id),
      text: m.text ?? m.caption ?? '',
      displayName: m.from?.username ?? m.from?.first_name,
      messageId: String(m.message_id),
      attachments,
      isGroup,
      mentioned: !isGroup || (m.entities ?? []).some((e) => e.type === 'mention'),
    });
  }

  private async download(fileId: string): Promise<Buffer> {
    const info = await (await this.deps.transport.request(`${this.api}/getFile?file_id=${encodeURIComponent(fileId)}`)).json<{ result: { file_path: string } }>();
    const base = (this.opt('apiBase') ?? API) + `/file/bot${this.need('token', 'TELEGRAM_BOT_TOKEN')}`;
    return (await this.deps.transport.request(`${base}/${info.result.file_path}`)).buffer();
  }

  async send(out: OutboundMessage): Promise<void> {
    for (const text of chunkText(out.text, 4096)) {
      await this.deps.transport.request(`${this.api}/sendMessage`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ chat_id: out.chatId, text, reply_to_message_id: out.replyTo ? Number(out.replyTo) : undefined }),
      });
    }
  }
}
