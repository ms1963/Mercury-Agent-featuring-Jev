/**
 * Gateway controller: owns the configured adapters and turns inbound platform
 * messages into agent turns.
 *
 * Pipeline for each inbound message:
 *   group filter → identity lookup (unknown → DM pairing code) → answer to an approval request
 *   → attachments saved (voice memos transcribed) → optional Jev triage
 *   (low confidence → human review queue) → agent turn (session continuity) → reply.
 */
import {
  approvalCode,
  newId,
  nowIso,
  NotFoundError,
  ReceiptService,
  type ApprovalService,
  type ReceiptBrief,
  type Attachment,
  type AttachmentStore,
  type Db,
  type EventBus,
  type Judgment,
  type Logger,
  type MercuryConfig,
  type PairingService,
  type Principal,
  type UserService,
  type VoiceService,
  cutOffNote,
  limitNote,
  type CutOff,
  type LimitReached,
} from '@mercury/core';
import { approvalReply } from './base.js';
import { adapterFactory } from './registry.js';
import { FetchTransport } from './transport.js';
import type { Adapter, AdapterStatus, HttpTransport, InboundMessage, WebhookRequest, WebhookResponse } from './types.js';

export interface TurnContext {
  platform: string;
  chatId: string;
  sessionId?: string;
  attachments: Attachment[];
}

export type TurnHandler = (principal: Principal, text: string, ctx: TurnContext) => Promise<{ output: string; sessionId: string; receipt?: ReceiptBrief; cutOff?: CutOff; limit?: LimitReached }>;

export interface GatewayDeps {
  config: MercuryConfig;
  db: Db;
  bus: EventBus;
  logger: Logger;
  users: UserService;
  pairing: PairingService;
  approvals: ApprovalService;
  attachments: AttachmentStore;
  voice: VoiceService;
  judgment: Judgment;
  handleTurn: TurnHandler;
  transport?: HttpTransport;
  /** Run receipts and undo (v5.16.0): enables `/receipt <id>` and `/undo <id>` from chat. */
  receipts?: ReceiptService;
}

export const TRIAGE_CATEGORIES = {
  respond: 'A normal request or question the assistant should answer.',
  ignore: 'Spam, automated notifications or messages that need no answer.',
  urgent: 'Time-critical issues a human should look at immediately.',
};

export class Gateway {
  readonly adapters = new Map<string, Adapter>();
  private errors = new Map<string, string>();
  /** Last chat per (platform,user) so approval prompts reach the right conversation. */
  private lastChat = new Map<string, string>();
  private unsubscribe?: () => void;

  constructor(private deps: GatewayDeps) {
    deps.approvals.chatAnswerable = (platform, userId) => this.canAsk(platform, userId);
  }

  /** True after start() until stop(): approval prompts are being routed to chats. */
  get running(): boolean {
    return !!this.unsubscribe;
  }

  /** The HTTP client the adapters use (also for checking an account before it is saved). */
  get transport(): HttpTransport {
    return this.deps.transport ?? new FetchTransport();
  }

  /** Instantiate adapters from config (`gateway.adapters.<name>.type`, defaults to name). */
  async start(): Promise<void> {
    if (this.running) return;
    const { config, logger } = this.deps;
    for (const [name, raw] of Object.entries(config.gateway.adapters)) {
      if (raw.enabled === false || this.adapters.has(name)) continue;
      await this.add(name, raw).catch((err: unknown) => {
        this.errors.set(name, String(err));
        logger.warn(`gateway adapter ${name} failed to start`, { error: String(err) });
      });
    }
    // Route approval prompts for gateway-originated runs to the originating chat.
    this.unsubscribe = this.deps.bus.on('approval.request', (e) => {
      const platform = String(e.data.platform ?? '');
      const chat = this.lastChat.get(`${platform}:${e.userId}`);
      if (!this.adapters.has(platform) || !chat) return;
      const code = approvalCode(String(e.data.id));
      const seconds = Math.round(Number(e.data.waitMs) / 1000);
      const text = [
        `Approval needed: ${String(e.data.title ?? e.data.tool)}`,
        String(e.data.detail ?? '').slice(0, 500),
        `Reply ${this.typed(platform, chat, `approve ${code}`)} or ${this.typed(platform, chat, `deny ${code}`)}${seconds > 0 ? ` within ${seconds} seconds` : ''}.`,
        // Code mode: the like is not asked again in this conversation.
        ...(e.data.remember ? [`Reply ${this.typed(platform, chat, `approve ${code} always`)} to allow this for the rest of the conversation.`] : []),
        ...(e.data.requireAdmin ? ['(Only an admin can approve this request.)'] : []),
      ].join('\n');
      void this.deliver(platform, chat, text).catch((err: unknown) => this.deps.logger.warn('approval request could not be delivered', { platform, error: String(err) }));
    });
  }

  /** Can this user be asked for an approval in a chat of this platform? */
  private canAsk(platform: string, userId: string): boolean {
    return this.running && !!this.adapters.get(platform)?.canApprove && this.lastChat.has(`${platform}:${userId}`);
  }

  private typed(platform: string, chatId: string, command: string): string {
    return this.adapters.get(platform)?.typed?.(command, chatId) ?? command;
  }

  /** Add and start one adapter (also used by plugins and tests). */
  async add(name: string, config: Record<string, unknown>, adapter?: Adapter): Promise<Adapter> {
    const type = String(config.type ?? name);
    if (!adapter) {
      const factory = adapterFactory(type);
      if (typeof factory !== 'function') throw new Error(`unknown adapter type "${type}"`);
      adapter = factory(name, config, { transport: this.transport, logger: this.deps.logger, publicUrl: this.deps.config.server.publicUrl });
    }
    await adapter.start((msg) => this.onInbound(msg));
    this.adapters.set(name, adapter);
    this.errors.delete(name);
    return adapter;
  }

  async stop(): Promise<void> {
    this.unsubscribe?.();
    this.unsubscribe = undefined;
    await Promise.all([...this.adapters.values()].map((a) => a.stop().catch(() => undefined)));
    this.adapters.clear();
  }

  /** Stop and remove a single running adapter (live disable). Safe/no-op if it is not running. */
  async remove(name: string): Promise<void> {
    const adapter = this.adapters.get(name);
    if (adapter) {
      await adapter.stop().catch(() => undefined);
      this.adapters.delete(name);
    }
    this.errors.delete(name);
  }

  /**
   * Snapshot of every adapter the UI should show: the live ones, the ones that failed to start, and
   * — so an Enable button has something to act on — the ones configured but explicitly disabled. The
   * `enabled` flag reflects the persisted `gateway.adapters.<name>.enabled` (default true), NOT live
   * connectivity (that is `status.connected`).
   */
  status(): Array<{ name: string; type: string; enabled: boolean; status: AdapterStatus }> {
    const configured = this.deps.config.gateway.adapters;
    const list = [...this.adapters.values()].map((a) => ({ name: a.name, type: a.type, enabled: configured[a.name]?.enabled !== false, status: a.status() }));
    const seen = new Set(list.map((e) => e.name));
    for (const [name, error] of this.errors) {
      if (seen.has(name)) continue;
      seen.add(name);
      list.push({ name, type: String(configured[name]?.type ?? name), enabled: configured[name]?.enabled !== false, status: { connected: false, error } });
    }
    for (const [name, raw] of Object.entries(configured)) {
      if (seen.has(name) || raw.enabled !== false) continue;
      seen.add(name);
      list.push({ name, type: String(raw.type ?? name), enabled: false, status: { connected: false, detail: 'disabled' } });
    }
    return list;
  }

  platforms(): string[] {
    return [...this.adapters.keys()];
  }

  async deliver(platform: string, chatId: string, text: string, attachments?: Attachment[]): Promise<void> {
    const adapter = this.adapters.get(platform);
    if (!adapter) throw new Error(`platform "${platform}" is not connected`);
    await adapter.send({ chatId, text, attachments });
    this.deps.bus.emit({ type: 'gateway.outbound', data: { platform, chatId, chars: text.length } });
  }

  async handleWebhook(name: string, req: WebhookRequest): Promise<WebhookResponse> {
    const adapter = this.adapters.get(name);
    if (!adapter?.handleWebhook) return { status: 404, body: { error: `no webhook adapter "${name}"` } };
    return adapter.handleWebhook(req);
  }

  // ---- review queue (triage) --------------------------------------------------
  reviewQueue(status = 'pending'): Array<Record<string, unknown>> {
    return this.deps.db.all<Record<string, unknown>>('SELECT * FROM review_queue WHERE status = ? ORDER BY created_at DESC LIMIT 200', status).map((r) => ({
      ...r,
      item: JSON.parse(String(r.item)),
      decision: r.decision ? JSON.parse(String(r.decision)) : null,
    }));
  }

  /** Resolve a queued item: "respond" runs the agent turn now, "dismiss" drops it. */
  async resolveReview(id: string, action: 'respond' | 'dismiss'): Promise<void> {
    const row = this.deps.db.get<{ item: string }>('SELECT item FROM review_queue WHERE id = ?', id);
    if (!row) throw new Error('review item not found');
    this.deps.db.run('UPDATE review_queue SET status = ? WHERE id = ?', action === 'respond' ? 'responded' : 'dismissed', id);
    if (action === 'respond') await this.process(JSON.parse(row.item) as InboundMessage, true);
  }

  // ---- inbound pipeline -------------------------------------------------------
  /** Entry point for adapters. Never throws (errors are logged and reported to the chat). */
  async onInbound(msg: InboundMessage): Promise<void> {
    try {
      await this.process(msg, false);
    } catch (err) {
      this.deps.logger.warn('gateway turn failed', { platform: msg.platform, error: String(err) });
      await this.deliver(msg.platform, msg.chatId, `Sorry, something went wrong: ${String(err)}`).catch(() => undefined);
    }
  }

  private async process(msg: InboundMessage, skipTriage: boolean): Promise<void> {
    const { users, pairing, config, bus } = this.deps;
    if (msg.isGroup && !msg.mentioned) return;
    bus.emit({ type: 'gateway.inbound', data: { platform: msg.platform, chatId: msg.chatId, from: msg.userId, displayName: msg.displayName, subject: msg.subject, preview: (msg.text ?? '').slice(0, 280) } });

    const user = users.findIdentity(msg.platform, msg.userId);
    if (!user) {
      if (!config.gateway.pairing) return this.reply(msg, 'This assistant is private. Ask the owner for access.');
      const req = pairing.request(msg.platform, msg.userId, msg.chatId, msg.displayName);
      return this.reply(
        msg,
        `Hi! I don't know you yet. Your pairing code is ${req.code}.\nAsk a Mercury user to approve it (web UI → Integrations, or \`mercury gateway pair ${req.code}\`). It expires at ${req.expiresAt}.`,
      );
    }
    const principal = users.principalFor(user);
    this.lastChat.set(`${msg.platform}:${user.id}`, msg.chatId);

    // Approval replies from chat.
    const answer = approvalReply(msg.text);
    if (answer) {
      const id = this.deps.approvals.findFor(answer.ref, principal);
      const ok = !!id && this.deps.approvals.resolveAs(id, answer.always ? 'always' : answer.approve, principal);
      return this.reply(msg, ok ? `Request ${answer.approve ? 'approved' : 'denied'}.` : 'No pending approval with that id. It may have expired.');
    }

    // Run receipts and undo (v5.16.0). Paired users only (checked above); the run owner or an admin.
    const rc = /^(?:@\S+\s+)?(?:\/(receipt|undo)(?:@\S+)?(?:\s+(\S+))?|(receipt|undo)\s+(r_\w+|run_\w+))(?:\s+(force|--force))?\s*$/i.exec(msg.text.trim());
    if (rc) return this.reply(msg, this.undoHint(msg, this.receiptCommand((rc[1] ?? rc[3])!.toLowerCase() as 'receipt' | 'undo', rc[2] ?? rc[4], !!rc[5], principal)));

    const { text, attachments } = await this.prepare(msg, user.id);
    if (!text.trim() && !attachments.length) return;

    if (config.gateway.triage && !skipTriage) {
      const verdict = await this.deps.judgment.triage({ from: msg.displayName ?? msg.userId, subject: msg.subject, body: text }, TRIAGE_CATEGORIES);
      if (verdict.category === 'ignore' && !verdict.needsReview) return;
      if (verdict.needsReview || verdict.category === 'urgent') {
        this.deps.db.run(
          'INSERT INTO review_queue (id, user_id, source, item, decision, status, created_at) VALUES (?,?,?,?,?,?,?)',
          newId('rev'), user.id, msg.platform, JSON.stringify({ ...msg, text, attachments: undefined }), JSON.stringify(verdict), 'pending', nowIso(),
        );
        return this.reply(msg, 'Thanks — your message was queued for human review.');
      }
    }

    const key = config.gateway.continuity === 'per-chat' ? `gw.session.chat:${msg.platform}:${msg.chatId}` : `gw.session.user:${user.id}`;
    const prev = this.deps.db.get<{ value: string }>('SELECT value FROM kv WHERE key = ?', key)?.value;
    const result = await this.deps.handleTurn(principal, text, { platform: msg.platform, chatId: msg.chatId, sessionId: prev, attachments });
    this.deps.db.run('INSERT OR REPLACE INTO kv (key, value) VALUES (?, ?)', key, result.sessionId);
    // One plain-text receipt line under a reply whose run used tools (v5.16.0).
    const line = result.receipt && this.deps.receipts ? this.undoHint(msg, ReceiptService.summaryLine(result.receipt)) : '';
    const out = [result.output, cutOffNote(result.cutOff), limitNote(result.limit), line].filter(Boolean).join('\n\n');
    if (out) await this.reply(msg, out);
  }

  /** Receipts name the command as "/undo r_..."; show it as it has to be typed in this chat. */
  private undoHint(msg: InboundMessage, text: string): string {
    return text.replace(/\/(undo r_\w+)/g, (_all, command: string) => this.typed(msg.platform, msg.chatId, command));
  }

  /** `/receipt <id>` and `/undo <id> [force]` from chat. Another user's receipt reads as not found. */
  private receiptCommand(cmd: 'receipt' | 'undo', id: string | undefined, force: boolean, principal: Principal): string {
    const receipts = this.deps.receipts;
    if (!receipts) return 'Run receipts are not available on this server.';
    if (!id) return cmd === 'receipt' ? 'Usage: /receipt <receipt id or run id>' : 'Usage: /undo <receipt id or run id> [force]';
    if (cmd === 'receipt') {
      const r = receipts.get(id, principal);
      return r ? ReceiptService.render(r) : `No receipt "${id}" that you can see.`;
    }
    try {
      return receipts.undo(id, principal, force).message;
    } catch (err) {
      if (err instanceof NotFoundError) return `No receipt "${id}" that you can see.`;
      return `Undo failed: ${String((err as Error)?.message ?? err)}`;
    }
  }

  /** Save attachments; voice memos are transcribed and their text becomes the prompt. */
  private async prepare(msg: InboundMessage, userId: string): Promise<{ text: string; attachments: Attachment[] }> {
    let text = msg.text;
    const saved: Attachment[] = [];
    for (const a of msg.attachments ?? []) {
      if (!a.data) continue;
      const att = await this.deps.attachments.save(userId, a.name, a.data, a.mime);
      if (a.voice && att.path) {
        const transcript = await this.deps.voice.transcribe(att.path, att.mime).catch((e: unknown) => `(transcription failed: ${String(e)})`);
        text = `${text ? `${text}\n` : ''}[voice memo] ${transcript}`;
      } else saved.push(att);
    }
    return { text, attachments: saved };
  }

  private async reply(msg: InboundMessage, text: string): Promise<void> {
    await this.deliver(msg.platform, msg.chatId, text);
  }
}
