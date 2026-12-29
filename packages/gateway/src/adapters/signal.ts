/**
 * Signal adapter via the signal-cli REST API (bbernhard/signal-cli-rest-api).
 * Inbound: polls `GET /v1/receive/{number}`. Outbound: `POST /v2/send`.
 * Config: url (SIGNAL_API_URL, default http://localhost:8080), number (SIGNAL_NUMBER).
 */
import { BaseAdapter, chunkText } from '../base.js';
import type { InboundAttachment, InboundMessage, OutboundMessage } from '../types.js';

interface SignalEnvelope {
  envelope: {
    source?: string;
    sourceNumber?: string;
    sourceName?: string;
    timestamp?: number;
    dataMessage?: { message?: string; groupInfo?: { groupId: string }; attachments?: Array<{ id: string; contentType: string; filename?: string }> };
  };
}

export class SignalAdapter extends BaseAdapter {
  readonly type = 'signal';
  override readonly canApprove = true;

  private get base(): string {
    return this.opt('url', 'SIGNAL_API_URL') ?? 'http://localhost:8080';
  }
  private get number(): string {
    return this.need('number', 'SIGNAL_NUMBER');
  }

  protected override async connect(): Promise<void> {
    this.state.detail = `polling ${this.base}`;
    this.poll((signal) => this.pollOnce(signal, (m) => this.inOrder(m.chatId, m.text, () => this.receive(m))), Number(this.config.intervalMs ?? 2000));
  }

  /** Fetch new messages (exposed for tests, which wait for the answers). */
  async pollOnce(signal?: AbortSignal, take: (m: Omit<InboundMessage, 'platform'>) => Promise<void> = (m) => this.receive(m)): Promise<void> {
    const res = await this.deps.transport.request(`${this.base}/v1/receive/${encodeURIComponent(this.number)}`, { signal });
    for (const { envelope: e } of (await res.json<SignalEnvelope[]>()) ?? []) {
      const dm = e.dataMessage;
      const from = e.sourceNumber ?? e.source;
      if (!dm || !from) continue;
      const attachments: InboundAttachment[] = [];
      for (const a of dm.attachments ?? []) {
        const data = await (await this.deps.transport.request(`${this.base}/v1/attachments/${a.id}`)).buffer().catch(() => undefined);
        attachments.push({ name: a.filename ?? a.id, mime: a.contentType, data, voice: a.contentType.startsWith('audio/') });
      }
      const group = dm.groupInfo?.groupId;
      await take({ userId: from, chatId: group ? `group.${group}` : from, text: dm.message ?? '', displayName: e.sourceName, messageId: String(e.timestamp ?? ''), attachments, isGroup: Boolean(group), mentioned: !group });
    }
  }

  async send(out: OutboundMessage): Promise<void> {
    for (const message of chunkText(out.text, 4000)) {
      await this.post(`${this.base}/v2/send`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ number: this.number, recipients: [out.chatId], message }),
      });
    }
  }
}
