/**
 * v5.16.0 Earned Autonomy: the per-tool track record and its levels.
 *
 *   - promotion by one level after `promoteAfter` consecutive clean calls, capped at maxLevel;
 *   - demotion by one level on a tool error, to level 0 on an incident (policy deny hit, rejected
 *     approval, budget overrun, undone run);
 *   - admin pins override the earned level (still capped by maxLevel);
 *   - modes: off (nothing recorded), track (recorded, approvals unchanged), enforce (levels 0/2/3 change
 *     the approval decision in ToolExecutor.approve()).
 */
import { afterEach, describe, expect, it } from 'vitest';
import { defineTool, ReceiptService, type RecordedAction, type ToolContext, type ToolServices } from '@mercury/core';
import { makeMercury } from './helpers.js';

type Ctx = Awaited<ReturnType<typeof makeMercury>>;

let ctx: Ctx | undefined;
afterEach(async () => {
  await ctx?.close();
  ctx = undefined;
});

async function boot(autonomy: Record<string, unknown>, extra: Record<string, unknown> = {}): Promise<Ctx> {
  ctx = await makeMercury({ autonomy, ...extra });
  return ctx;
}

const clean = { kind: 'clean' } as const;

function recorded(seq: number, tool: string, over: Partial<RecordedAction> = {}): RecordedAction {
  return {
    seq,
    tool,
    risk: 'moderate',
    argsSha: 'a'.repeat(64),
    outcome: 'ok',
    approval: { asked: false, decision: 'allowed', reason: 'test' },
    reversible: false,
    evidence: '',
    outputSha: 'b'.repeat(64),
    durationMs: 1,
    at: new Date().toISOString(),
    ran: true,
    policyDenied: false,
    ...over,
  };
}

describe('AutonomyTracker: track record', () => {
  it('promotes after promoteAfter consecutive clean calls and stops at maxLevel', async () => {
    const { m } = await boot({ mode: 'track', promoteAfter: 3, defaultLevel: 1, maxLevel: 2 });
    const t = m.autonomy;
    expect(t.describe('calc')).toMatchObject({ earned: 1, effective: 1, cleanCount: 0, toNextPromotion: 3 });
    expect(t.apply('calc', clean)).toBe(1);
    expect(t.apply('calc', clean)).toBe(1);
    expect(t.describe('calc')).toMatchObject({ cleanCount: 2, toNextPromotion: 1 });
    expect(t.apply('calc', clean)).toBe(2);
    expect(t.describe('calc')).toMatchObject({ earned: 2, effective: 2, cleanCount: 0, toNextPromotion: null });
    // At the ceiling: more clean calls never go past maxLevel.
    for (let i = 0; i < 7; i++) t.apply('calc', clean);
    expect(t.effectiveLevel('calc')).toBe(2);
    expect(t.describe('calc').earned).toBe(2);
    const promo = m.db.get<{ details: string }>("SELECT details FROM audit WHERE action = 'autonomy.promote' AND target = 'calc'");
    expect(JSON.parse(promo!.details)).toMatchObject({ from: 1, to: 2 });
  });

  it('demotes by one level on a failure and to level 0 on an incident', async () => {
    const { m } = await boot({ mode: 'track', promoteAfter: 2, defaultLevel: 1, maxLevel: 3 });
    const t = m.autonomy;
    for (let i = 0; i < 4; i++) t.apply('fetch', clean);
    expect(t.effectiveLevel('fetch')).toBe(3);
    t.apply('fetch', clean);
    expect(t.apply('fetch', { kind: 'failure', reason: 'tool error' })).toBe(2);
    expect(t.describe('fetch')).toMatchObject({ earned: 2, failures: 1, cleanCount: 0 });
    expect(t.apply('fetch', { kind: 'incident', reason: 'approval rejected' })).toBe(0);
    const d = t.describe('fetch');
    expect(d).toMatchObject({ earned: 0, effective: 0, incidents: 1, lastIncidentReason: 'approval rejected', toNextPromotion: 2 });
    expect(d.lastIncidentAt).toBeTruthy();
    // A failure never goes below 0.
    expect(t.apply('fetch', { kind: 'failure', reason: 'tool error' })).toBe(0);
    // Neutral outcomes change nothing.
    expect(t.apply('fetch', { kind: 'neutral' })).toBeUndefined();
    expect(t.describe('fetch').failures).toBe(2);
    const demotes = m.db.all<{ details: string }>("SELECT details FROM audit WHERE action = 'autonomy.demote' AND target = 'fetch' ORDER BY seq");
    expect(demotes.map((r) => JSON.parse(r.details).kind)).toEqual(['failure', 'incident']);
  });

  it('emits promote/demote events on the bus', async () => {
    const { m } = await boot({ mode: 'track', promoteAfter: 1, maxLevel: 2 });
    const events: string[] = [];
    m.bus.on('autonomy.promote', () => events.push('promote'));
    m.bus.on('autonomy.demote', () => events.push('demote'));
    m.autonomy.apply('x', clean);
    m.autonomy.apply('x', { kind: 'incident', reason: 'policy deny hit' });
    expect(events).toEqual(['promote', 'demote']);
  });

  it('caps earned and pinned levels at maxLevel; pins override the earned level', async () => {
    const { m } = await boot({ mode: 'track', promoteAfter: 1, defaultLevel: 1, maxLevel: 1, pins: { pinned_low: 0, pinned_high: 3 } });
    const t = m.autonomy;
    for (let i = 0; i < 5; i++) t.apply('free', clean);
    expect(t.effectiveLevel('free')).toBe(1);
    // A pin of 3 is still capped by maxLevel 1.
    expect(t.effectiveLevel('pinned_high')).toBe(1);
    // A pin of 0 wins over an earned level of 1.
    t.apply('pinned_low', clean);
    expect(t.describe('pinned_low')).toMatchObject({ earned: 1, pinned: 0, effective: 0, toNextPromotion: null });
    // Pins are live config: removing it restores the earned level.
    m.config.autonomy.pins = {};
    expect(t.effectiveLevel('pinned_low')).toBe(1);
  });

  it('lists tools with a record, pinned tools and extras; reset forgets the record', async () => {
    const { m } = await boot({ mode: 'track', promoteAfter: 1, maxLevel: 2, pins: { pinned: 0 } });
    m.autonomy.apply('used', clean);
    expect(m.autonomy.list(['extra']).map((x) => x.tool)).toEqual(['extra', 'pinned', 'used']);
    m.autonomy.reset('used');
    expect(m.autonomy.describe('used')).toMatchObject({ earned: 1, cleanCount: 0 });
    expect(m.autonomy.describe('used').updatedAt).toBeUndefined();
  });

  it('records nothing in mode off', async () => {
    const { m } = await boot({ mode: 'off', promoteAfter: 1 });
    expect(m.autonomy.apply('calc', clean)).toBeUndefined();
    expect(m.autonomy.apply('calc', { kind: 'incident', reason: 'x' })).toBeUndefined();
    expect(m.db.get<{ n: number }>('SELECT COUNT(*) AS n FROM autonomy_track')!.n).toBe(0);
    expect(m.autonomy.enforcing).toBe(false);
  });
});

describe('ReceiptService feeds the track record', () => {
  it('track mode: clean, failure and incident outcomes from a receipt update the tools', async () => {
    const { m } = await boot({ mode: 'track', promoteAfter: 2, maxLevel: 2 });
    const userId = (await m.localPrincipal()).userId;
    m.receipts.actions.record('run-1', recorded(1, 'good'));
    m.receipts.actions.record('run-1', recorded(2, 'good'));
    m.receipts.actions.record('run-1', recorded(3, 'flaky', { outcome: 'error' }));
    m.receipts.actions.record('run-1', recorded(4, 'blocked', { outcome: 'denied', ran: false, policyDenied: true, policyRule: 'no-x' }));
    m.receipts.actions.record('run-1', recorded(5, 'asked', { outcome: 'denied', ran: false, approval: { asked: true, decision: 'rejected', reason: 'user' } }));
    const brief = m.receipts.issue({ runId: 'run-1', userId, taskType: 'chat', runStatus: 'completed', usage: { inputTokens: 0, outputTokens: 0, cost: 0 } })!;
    expect(m.autonomy.describe('good').earned).toBe(2);
    expect(m.autonomy.describe('flaky')).toMatchObject({ earned: 0, failures: 1 });
    expect(m.autonomy.describe('blocked')).toMatchObject({ earned: 0, incidents: 1, lastIncidentReason: 'policy deny hit (no-x)' });
    expect(m.autonomy.describe('asked')).toMatchObject({ earned: 0, incidents: 1, lastIncidentReason: 'approval rejected' });
    const rc = m.receipts.get(brief.id)!;
    expect(rc.actions.map((a) => a.track)).toEqual(['clean', 'clean', 'failure', 'incident', 'incident']);
    expect(rc.autonomy.mode).toBe('track');
  });

  it('a budget overrun counts as one incident per tool used in the run', async () => {
    const { m } = await boot({ mode: 'track', promoteAfter: 5, maxLevel: 2 });
    const userId = (await m.localPrincipal()).userId;
    m.receipts.actions.record('run-b', recorded(1, 'calc'));
    m.receipts.actions.record('run-b', recorded(2, 'calc'));
    const brief = m.receipts.issue({ runId: 'run-b', userId, taskType: 'chat', runStatus: 'stopped', budgetExceeded: true, usage: { inputTokens: 0, outputTokens: 0, cost: 1 } })!;
    expect(m.autonomy.describe('calc')).toMatchObject({ earned: 0, incidents: 1, lastIncidentReason: 'budget overrun in the run' });
    const rc = m.receipts.get(brief.id)!;
    expect(rc.budgetOverrun).toBe(true);
    expect(rc.actions.map((a) => a.track)).toEqual(['incident', 'neutral']);
  });

  it('mode off: receipts are still issued, but the track record is not touched', async () => {
    const { m } = await boot({ mode: 'off', promoteAfter: 1 });
    const userId = (await m.localPrincipal()).userId;
    m.receipts.actions.record('run-off', recorded(1, 'calc', { outcome: 'error' }));
    const brief = m.receipts.issue({ runId: 'run-off', userId, taskType: 'chat', runStatus: 'completed', usage: { inputTokens: 0, outputTokens: 0, cost: 0 } })!;
    expect(brief).toBeDefined();
    expect(m.receipts.get(brief.id)!.actions[0]!.track).toBeUndefined();
    expect(m.autonomy.describe('calc')).toMatchObject({ earned: 1, failures: 0 });
  });

  it('classify() is the single source of outcome kinds', () => {
    expect(ReceiptService.classify(recorded(1, 'x'))).toEqual({ kind: 'clean' });
    expect(ReceiptService.classify(recorded(1, 'x', { outcome: 'error' })).kind).toBe('failure');
  });
});

describe('ToolExecutor and autonomy levels', () => {
  const ADMIN = { userId: 'admin-1', username: 'admin', role: 'admin' as const, kind: 'user' as const, scopes: ['*'] };

  /** Boot with tools: lvl0 (green), y_mod (yellow moderate), y_dng (yellow dangerous), g_mod (green). */
  async function bootExec(mode: 'off' | 'track' | 'enforce', pins: Record<string, number>, extra: { maxLevel?: number; approvals?: Record<string, unknown>; policies?: unknown[] } = {}) {
    const states = { y_mod: 'yellow', y_dng: 'yellow', y_low: 'yellow' };
    const c = await boot(
      { mode, maxLevel: extra.maxLevel ?? 2, pins },
      {
        tools: { approvals: { toolStates: states, ...(extra.approvals ?? {}) } },
        ...(extra.policies ? { security: { policies: { builtins: false, rules: extra.policies } } } : {}),
      },
    );
    const ran: Record<string, number> = {};
    const mk = (name: string, risk: 'safe' | 'moderate' | 'dangerous') =>
      defineTool({
        name,
        description: 'test tool',
        toolset: 'test',
        risk,
        parameters: { type: 'object', properties: { n: { type: 'number' } } },
        async execute() {
          ran[name] = (ran[name] ?? 0) + 1;
          return { content: `${name} done` };
        },
      });
    for (const [n, r] of [['lvl0', 'moderate'], ['g_mod', 'moderate'], ['y_mod', 'moderate'], ['y_dng', 'dangerous'], ['y_low', 'moderate']] as const) c.m.tools.register(mk(n, r));
    let asked = 0;
    let answer = true;
    c.m.approvals.setHandler('cli', async () => {
      asked++;
      return answer;
    });
    const events: Array<{ type: string; tool?: string; level?: number }> = [];
    for (const type of ['autonomy.ask', 'autonomy.allow'] as const) c.m.bus.on(type, (e) => events.push({ type, ...(e.data as { tool?: string; level?: number }) }));
    const run = async (name: string) => {
      const runId = 'run-' + Math.random().toString(36).slice(2);
      const tctx: ToolContext = {
        principal: ADMIN,
        runId,
        platform: 'cli',
        workdir: c.dir,
        depth: 0,
        services: {} as unknown as ToolServices,
        emit: () => {},
        requestApproval: (req) => c.m.approvals.request(req, { userId: ADMIN.userId, platform: 'cli' }),
        approvalAnswerable: () => c.m.approvals.isAnswerable('cli'),
      };
      const before = asked;
      const res = await c.m.executor.execute({ id: 'c1', name, arguments: { n: 1 } }, tctx, { untrustedSeen: false, userRequest: 'do it' });
      const action = c.m.receipts.actions.take(runId)[0];
      return { res, asked: asked - before, action };
    };
    return {
      ...c,
      ran,
      events,
      run,
      setAnswer: (v: boolean) => {
        answer = v;
      },
    };
  }

  it('enforce, level 0: even a GREEN tool asks first; a rejection stops it', async () => {
    const x = await bootExec('enforce', { lvl0: 0 });
    let r = await x.run('lvl0');
    expect(r.asked).toBe(1);
    expect(r.res.ok).toBe(true);
    expect(r.action).toMatchObject({ level: 0, state: 'green', approval: { asked: true, decision: 'approved' } });
    expect(x.events).toContainEqual(expect.objectContaining({ type: 'autonomy.ask', tool: 'lvl0', level: 0 }));
    x.setAnswer(false);
    r = await x.run('lvl0');
    expect(r.asked).toBe(1);
    expect(r.res.ok).toBe(false);
    expect(x.ran.lvl0).toBe(1);
    expect(r.action).toMatchObject({ outcome: 'denied', approval: { asked: true, decision: 'rejected' } });
    expect(ReceiptService.classify(r.action!)).toMatchObject({ kind: 'incident' });
    // A green tool without a pin (default level 1) runs without a prompt.
    expect((await x.run('g_mod')).asked).toBe(0);
  });

  it('enforce, level 1: a YELLOW tool still asks (unchanged behaviour)', async () => {
    const x = await bootExec('enforce', {});
    const r = await x.run('y_low');
    expect(r.asked).toBe(1);
    expect(r.action!.level).toBe(1);
    expect(r.action!.approval.decision).toBe('approved');
  });

  it('enforce, level 2: a YELLOW non-dangerous tool runs without asking; a dangerous one still asks', async () => {
    const x = await bootExec('enforce', { y_mod: 2, y_dng: 2 });
    const mod = await x.run('y_mod');
    expect(mod.asked).toBe(0);
    expect(mod.res.ok).toBe(true);
    expect(mod.action).toMatchObject({ level: 2, approval: { asked: false, decision: 'allowed' } });
    expect(mod.action!.approval.reason).toMatch(/autonomy level 2/);
    expect(x.events).toContainEqual(expect.objectContaining({ type: 'autonomy.allow', tool: 'y_mod', level: 2 }));
    const dng = await x.run('y_dng');
    expect(dng.asked).toBe(1);
    expect(dng.action!.level).toBe(2);
  });

  it('enforce, level 3: a YELLOW dangerous tool runs without asking', async () => {
    const x = await bootExec('enforce', { y_dng: 3 }, { maxLevel: 3 });
    const r = await x.run('y_dng');
    expect(r.asked).toBe(0);
    expect(r.res.ok).toBe(true);
    expect(r.action).toMatchObject({ level: 3, approval: { asked: false } });
  });

  it('enforce, level 3 is capped by maxLevel 2: the dangerous tool asks', async () => {
    const x = await bootExec('enforce', { y_dng: 3 }, { maxLevel: 2 });
    const r = await x.run('y_dng');
    expect(r.asked).toBe(1);
    expect(r.action!.level).toBe(2);
  });

  it('enforce: a policy deny still blocks a level 3 tool and approvals.mode=deny is not bypassed', async () => {
    const x = await bootExec('enforce', { y_mod: 3 }, { maxLevel: 3, policies: [{ id: 'no-ymod', description: 'never', tool: 'y_mod', effect: 'deny' }] });
    const r = await x.run('y_mod');
    expect(r.res.ok).toBe(false);
    expect(r.asked).toBe(0);
    expect(r.action).toMatchObject({ outcome: 'denied', policyRule: 'no-ymod', policyDenied: true });

    await x.close();
    ctx = undefined;
    // approvals.mode=deny keeps the normal path: the level-2 fast path is skipped and the YELLOW tool
    // goes to a human as before (YELLOW always routes to a human, whatever approvals.mode says).
    const y = await bootExec('enforce', { y_low: 2 }, { approvals: { mode: 'deny' } });
    const d = await y.run('y_low');
    expect(d.asked).toBe(1);
    expect(d.action!.approval.reason).not.toMatch(/autonomy level/);
    expect(y.events).toEqual([]);
  });

  it('track: levels are recorded but approvals do not change', async () => {
    const x = await bootExec('track', { lvl0: 0, y_mod: 2 });
    const g = await x.run('lvl0');
    expect(g.asked).toBe(0);
    expect(g.res.ok).toBe(true);
    expect(g.action!.level).toBe(0);
    const y = await x.run('y_mod');
    expect(y.asked).toBe(1);
    expect(y.action!.level).toBe(2);
    expect(x.events).toEqual([]);
  });

  it('off: no level is recorded and approvals do not change', async () => {
    const x = await bootExec('off', { lvl0: 0, y_mod: 2 });
    const g = await x.run('lvl0');
    expect(g.asked).toBe(0);
    expect(g.action!.level).toBeUndefined();
    const y = await x.run('y_mod');
    expect(y.asked).toBe(1);
    expect(y.action!.level).toBeUndefined();
  });

  it('switching the mode at runtime takes effect on the next call', async () => {
    const x = await bootExec('track', { lvl0: 0 });
    expect((await x.run('lvl0')).asked).toBe(0);
    x.m.config.autonomy.mode = 'enforce';
    expect((await x.run('lvl0')).asked).toBe(1);
  });
});
