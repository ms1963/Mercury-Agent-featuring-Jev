/**
 * Slack adapter. Inbound: Events API (`/webhooks/<name>`) with signing-secret
 * verification and url_verification handshake. Outbound: chat.postMessage.
 * Slack answers a refused call with HTTP 200 and `{ ok: false, error }`, so every answer is read.
 * An event can arrive more than once; `event_id` tells the repetition from a new message.
 * Config: token (SLACK_BOT_TOKEN), signingSecret (SLACK_SIGNING_SECRET), apiBase.
 * The Slack app is created from docs/slack-app-manifest.yaml.
 */
import { verifySlackSignature } from '@mercury/core';
import { AdapterError, BaseAdapter, chunkText } from '../base.js';
import type { OutboundMessage, WebhookRequest, WebhookResponse } from '../types.js';

interface SlackEvent {
  type: string;
  challenge?: string;
  event_id?: string;
  event?: { type: string; subtype?: string; user?: string; text?: string; channel?: string; channel_type?: string; bot_id?: string; ts?: string };
}

interface SlackAnswer {
  ok?: boolean;
  error?: string;
  /** The permission that is missing, with error "missing_scope". */
  needed?: string;
}

/** These never get better by waiting. */
const REFUSED_TOKEN = new Set(['invalid_auth', 'not_authed', 'account_inactive', 'token_revoked', 'token_expired', 'no_permission', 'team_access_not_granted']);
/** Messages of a person: written, with a file, or answered in a thread and shown in the channel. Edits and joins are not questions. */
const PERSON_SUBTYPES = new Set([undefined, 'file_share', 'thread_broadcast']);
/** Slack repeats an event for about an hour; this many ids cover far more than that for one assistant. */
const REMEMBERED_EVENTS = 1000;

/** Slack's own notation → plain text: `<https://a.b|Label>`, `<@U1|ann>`, `<#C1|general>`, `<!here>`, `&amp;`. */
export function fromSlackText(text: string, botUserId?: string): string {
  return text
    .replace(/<([^<>]*)>/g, (_all, inner: string) => {
      const cut = inner.indexOf('|');
      const target = cut < 0 ? inner : inner.slice(0, cut);
      const label = cut < 0 ? '' : inner.slice(cut + 1);
      if (target.startsWith('@')) return target.slice(1) === botUserId ? '' : `@${label || target.slice(1)}`;
      if (target.startsWith('#')) return `#${label || target.slice(1)}`;
      if (target.startsWith('!')) return `@${label.replace(/^@/, '') || target.slice(1).split('^')[0]}`;
      const url = target.replace(/^mailto:/, '');
      return label && label !== url && !url.endsWith(`//${label}`) ? `${label} (${url})` : url;
    })
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&amp;/g, '&')
    .trim();
}

/**
 * Markdown → Slack's notation. `&`, `<` and `>` are escaped everywhere, so an answer can neither ping
 * a channel (`<!channel>`) nor hide a link. Code keeps its text.
 */
export function toSlackText(markdown: string): string {
  const safe = markdown.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  return safe
    .split(/(```[\s\S]*?```|`[^`\n]+`)/)
    .map((part, i) => {
      if (i % 2) return part.startsWith('```') ? part.replace(/^```[\w+-]+\n/, '```\n') : part;
      return part
        .split('\n')
        .map((line) => {
          const heading = /^#{1,6} +(\S.*)$/.exec(line);
          if (heading) return `*${heading[1]!.replaceAll('**', '').trim()}*`;
          return line
            .replace(/^( *)[-*] (?=\S)/, '$1• ')
            .replace(/^&gt; ?/, '> ')
            .replace(/!?\[([^[\]\n]+)\]\((https?:\/\/[^\s()|]+)\)/g, '<$2|$1>')
            .replace(/\*\*([^*\n]+)\*\*/g, '*$1*')
            .replace(/~~([^~\n]+)~~/g, '~$1~');
        })
        .join('\n');
    })
    .join('');
}

export class SlackAdapter extends BaseAdapter {
  readonly type = 'slack';
  override readonly canApprove = true;
  private botUserId?: string;
  private readonly seen = new Set<string>();

  protected override async connect(): Promise<void> {
    this.need('token', 'SLACK_BOT_TOKEN');
    this.need('signingSecret', 'SLACK_SIGNING_SECRET');
    this.state.detail = 'Events API webhook';
    try {
      const me = await this.call<{ user?: string; user_id?: string; team?: string }>('auth.test', {});
      this.botUserId = me.user_id;
      if (me.user) this.state.account = `@${me.user}`;
      if (me.team) this.state.detail = `Events API webhook, workspace ${me.team}`;
    } catch (err) {
      // A refused token can never work. A Slack that cannot be reached right now can still send events later.
      if (err instanceof AdapterError && err.code === 'unauthorized') throw err;
      this.deps.logger.warn('slack: the bot account could not be checked', { error: this.safeError(err) });
    }
  }

  /** In a channel (an id that does not start with D) Slack hands over only messages that mention the bot. */
  override typed(command: string, chatId: string): string {
    return chatId.startsWith('D') ? command : `${this.state.account ?? '@Mercury'} ${command}`;
  }

  async handleWebhook(req: WebhookRequest): Promise<WebhookResponse> {
    const secret = this.need('signingSecret', 'SLACK_SIGNING_SECRET');
    if (!verifySlackSignature(secret, req.body, req.headers['x-slack-request-timestamp'], req.headers['x-slack-signature'])) {
      return { status: 401, body: 'invalid signature' };
    }
    const payload = JSON.parse(req.body) as SlackEvent;
    if (payload.type === 'url_verification') return { status: 200, body: { challenge: payload.challenge } };
    const ev = payload.event;
    // Ignore bot messages (including our own) to avoid loops.
    if (ev && (ev.type === 'message' || ev.type === 'app_mention') && PERSON_SUBTYPES.has(ev.subtype) && !ev.bot_id && ev.user && ev.user !== this.botUserId && ev.channel && this.isNew(payload.event_id)) {
      const isGroup = ev.channel_type !== 'im';
      void this.receive({ userId: ev.user, chatId: ev.channel, text: fromSlackText(ev.text ?? '', this.botUserId), messageId: ev.ts, isGroup, mentioned: !isGroup || ev.type === 'app_mention' });
    }
    return { status: 200, body: { ok: true } };
  }

  async send(out: OutboundMessage): Promise<void> {
    for (const text of chunkText(out.text, 3500)) {
      await this.call('chat.postMessage', { channel: out.chatId, text: toSlackText(text), thread_ts: out.replyTo });
    }
  }

  /** False for an event that was already handled. */
  private isNew(eventId: string | undefined): boolean {
    if (!eventId) return true;
    if (this.seen.has(eventId)) return false;
    this.seen.add(eventId);
    if (this.seen.size > REMEMBERED_EVENTS) this.seen.delete(this.seen.values().next().value!);
    return true;
  }

  private async call<T>(method: string, body: object): Promise<T & SlackAnswer> {
    const res = await this.post(`${this.opt('apiBase') ?? 'https://slack.com/api'}/${method}`, {
      headers: { authorization: `Bearer ${this.need('token', 'SLACK_BOT_TOKEN')}`, 'content-type': 'application/json; charset=utf-8' },
      body: JSON.stringify(body),
    });
    const data = await res.json<T & SlackAnswer>().catch(() => ({}) as T & SlackAnswer);
    if (data.ok === false) {
      const reason = `${data.error ?? 'unknown reason'}${data.needed ? `, the app needs the permission ${data.needed}` : ''}`;
      throw this.refused(`slack ${method} failed: ${reason}`, REFUSED_TOKEN.has(data.error ?? '') ? 'unauthorized' : 'api');
    }
    return data;
  }
}
