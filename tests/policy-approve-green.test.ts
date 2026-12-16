/**
 * v5.13.1: a policy-as-code `approve` rule is binding for GREEN tools.
 *
 * Before 5.13.1 only `deny` rules affected a GREEN tool: the GREEN branch of ToolExecutor.approve()
 * returned "always allowed" before the policy `approve` verdict was consulted, so a rule such as
 * "payments over 100 EUR need approval" never prompted for a green payment tool. These tests pin the
 * fixed behaviour with the REAL PolicyCodeEngine (config rules and the built-ins):
 *  - a matching `approve` rule routes the ONE call to a human (yes -> runs, no -> blocked);
 *  - a call the rule does not match still runs without a prompt (GREEN stays GREEN);
 *  - the built-in external-email rule prompts for a green email tool;
 *  - with nobody to answer, unattended=deny refuses, unattended=gate asks the smart gate and fails
 *    closed for dangerous tools;
 *  - a non-admin host-access tool's policy prompt requires an admin answer;
 *  - the decision is visible on the bus (`policy.approval`, state green) and in the audit log.
 */
import { describe, it, expect, vi } from 'vitest';
import {
  ConfigSchema,
  EventBus,
  PolicyEngine,
  PolicyCodeEngine,
  ToolRegistry,
  ToolExecutor,
  ApprovalService,
  defineTool,
  type Judgment,
  type ToolContext,
  type ToolServices,
  type RunSecurityState,
  type Principal,
  type MercuryConfig,
} from '@mercury/core';

const principal = (role: 'admin' | 'user' = 'user'): Principal => ({
  userId: role === 'admin' ? 'admin-1' : 'user-1',
  username: role,
  role,
  kind: 'user',
  scopes: ['*'],
});

function gateStub(approve: boolean) {
  const calls: string[] = [];
  const judgment = {
    gateToolCall: vi.fn(async (input: { tool: string }) => {
      calls.push(input.tool);
      return { approve, probability: approve ? 0.9 : 0.1 };
    }),
  } as unknown as Judgment;
  return { judgment, calls };
}

function setup(cfg: MercuryConfig, judgment?: Judgment) {
  const bus = new EventBus();
  const registry = new ToolRegistry(cfg);
  const audit = { record: vi.fn() };
  const executor = new ToolExecutor(cfg, registry, new PolicyEngine(), bus, judgment, undefined, audit as never, new PolicyCodeEngine(cfg));
  return { bus, registry, executor, audit };
}

function payTool(ran: { value: boolean }, extra: { risk?: 'safe' | 'moderate' | 'dangerous'; hostAccess?: boolean } = {}) {
  return defineTool({
    name: 'make_payment',
    description: 'test payment tool',
    toolset: 'test',
    risk: extra.risk ?? 'moderate',
    ...(extra.hostAccess ? { hostAccess: true } : {}),
    parameters: { type: 'object', properties: { amount: { type: 'number' } } },
    async execute() {
      ran.value = true;
      return { content: 'paid' };
    },
  });
}

function emailTool(ran: { value: boolean }) {
  return defineTool({
    name: 'send_email',
    description: 'test email tool',
    toolset: 'test',
    risk: 'moderate',
    parameters: { type: 'object', properties: { to: { type: 'string' } } },
    async execute() {
      ran.value = true;
      return { content: 'sent' };
    },
  });
}

function ctxFor(approvals: ApprovalService, platform = 'cli', role: 'admin' | 'user' = 'user'): ToolContext {
  return {
    principal: principal(role),
    runId: 'run-' + Math.random().toString(36).slice(2),
    platform,
    workdir: '/tmp',
    depth: 0,
    services: {} as unknown as ToolServices,
    emit: () => {},
    requestApproval: (req) => approvals.request(req, { userId: role === 'admin' ? 'admin-1' : 'user-1', platform }),
    approvalAnswerable: () => approvals.isAnswerable(platform),
  };
}

const fresh = (): RunSecurityState => ({ untrustedSeen: false, userRequest: 'pay the invoice' });
const call = (name: string, args: Record<string, unknown>) => ({ id: 'c1', name, arguments: args });

/** Payment-cap rule from config (built-ins off so only this rule is active). */
const capCfg = (approvals: Record<string, unknown> = {}) =>
  ConfigSchema.parse({
    tools: { approvals },
    security: {
      policies: {
        builtins: false,
        rules: [{ id: 'pay-cap', description: 'Payments over 100 need approval', tool: '*pay*', effect: 'approve', maxAmountField: 'amount', maxAmount: 100 }],
      },
    },
  });

describe('policy-as-code approve is binding for GREEN tools (v5.13.1)', () => {
  it('the tool really is GREEN by default (precondition)', async () => {
    const { executor, registry, bus } = setup(capCfg());
    const approvals = new ApprovalService(bus);
    let asked = 0;
    approvals.setHandler('cli', async () => { asked++; return true; });
    const ran = { value: false };
    registry.register(payTool(ran));
    // Below the cap: the rule does not trigger, so the GREEN tool runs without a prompt.
    const res = await executor.execute(call('make_payment', { amount: 40 }), ctxFor(approvals), fresh());
    expect(res.ok).toBe(true);
    expect(ran.value).toBe(true);
    expect(asked).toBe(0);
  });

  it('a matching approve rule asks the human; YES runs the call', async () => {
    const { executor, registry, bus } = setup(capCfg());
    const approvals = new ApprovalService(bus);
    const seen: Array<{ detail?: string; requireAdmin?: boolean }> = [];
    approvals.setHandler('cli', async (req) => { seen.push({ detail: req.detail, requireAdmin: req.requireAdmin }); return true; });
    const ran = { value: false };
    registry.register(payTool(ran));
    const res = await executor.execute(call('make_payment', { amount: 250 }), ctxFor(approvals), fresh());
    expect(seen).toHaveLength(1);
    expect(seen[0].detail).toMatch(/pay-cap/);
    expect(seen[0].detail).toMatch(/amount=250 exceeds limit 100/);
    expect(seen[0].requireAdmin).toBeFalsy();
    expect(res.ok).toBe(true);
    expect(ran.value).toBe(true);
  });

  it('a matching approve rule asks the human; NO blocks the call', async () => {
    const { executor, registry, bus } = setup(capCfg());
    const approvals = new ApprovalService(bus);
    approvals.setHandler('cli', async () => false);
    const ran = { value: false };
    registry.register(payTool(ran));
    const res = await executor.execute(call('make_payment', { amount: 250 }), ctxFor(approvals), fresh());
    expect(res.ok).toBe(false);
    expect(ran.value).toBe(false);
  });

  it('emits policy.approval (state green) and writes a policy.approve audit entry', async () => {
    const { executor, registry, bus, audit } = setup(capCfg());
    const events: Array<Record<string, unknown>> = [];
    bus.on('policy.approval', (e) => { events.push(e.data as Record<string, unknown>); });
    const approvals = new ApprovalService(bus);
    approvals.setHandler('cli', async () => true);
    registry.register(payTool({ value: false }));
    await executor.execute(call('make_payment', { amount: 500 }), ctxFor(approvals), fresh());
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({ tool: 'make_payment', rule: 'pay-cap', state: 'green' });
    const actions = audit.record.mock.calls.map((c) => c[1]);
    expect(actions).toContain('policy.approve');
  });

  it('the built-in external-email rule prompts for a GREEN email tool', async () => {
    const cfg = ConfigSchema.parse({ security: { policies: { builtins: true, allowedEmailDomains: ['example.com'] } } });
    const { executor, registry, bus } = setup(cfg);
    const approvals = new ApprovalService(bus);
    let asked = 0;
    approvals.setHandler('cli', async () => { asked++; return false; });
    const ran = { value: false };
    registry.register(emailTool(ran));
    const internal = await executor.execute(call('send_email', { to: 'bob@example.com' }), ctxFor(approvals), fresh());
    expect(internal.ok).toBe(true);
    expect(asked).toBe(0);
    ran.value = false;
    const external = await executor.execute(call('send_email', { to: 'eve@elsewhere.org' }), ctxFor(approvals), fresh());
    expect(asked).toBe(1);
    expect(external.ok).toBe(false);
    expect(ran.value).toBe(false);
  });

  it('nobody to answer + unattended=deny refuses the call', async () => {
    const { executor, registry, bus } = setup(capCfg({ unattended: 'deny' }));
    const approvals = new ApprovalService(bus); // no handler on 'web', not API-answerable
    const ran = { value: false };
    registry.register(payTool(ran));
    const res = await executor.execute(call('make_payment', { amount: 250 }), ctxFor(approvals, 'web'), fresh());
    expect(res.ok).toBe(false);
    expect(res.result.content).toMatch(/unattended=deny/);
    expect(ran.value).toBe(false);
  });

  it('nobody to answer + unattended=gate lets the smart gate decide (approve and reject)', async () => {
    for (const verdict of [true, false]) {
      const { judgment, calls } = gateStub(verdict);
      const { executor, registry, bus } = setup(capCfg({ unattended: 'gate' }), judgment);
      const approvals = new ApprovalService(bus);
      const ran = { value: false };
      registry.register(payTool(ran));
      const res = await executor.execute(call('make_payment', { amount: 250 }), ctxFor(approvals, 'web'), fresh());
      expect(calls).toEqual(['make_payment']);
      expect(res.ok).toBe(verdict);
      expect(ran.value).toBe(verdict);
    }
  });

  it('nobody to answer + unattended=gate fails closed for a dangerous GREEN tool', async () => {
    const { judgment, calls } = gateStub(true);
    const { executor, registry, bus } = setup(capCfg({ unattended: 'gate' }), judgment);
    const approvals = new ApprovalService(bus);
    const ran = { value: false };
    registry.register(payTool(ran, { risk: 'dangerous' }));
    const res = await executor.execute(call('make_payment', { amount: 250 }), ctxFor(approvals, 'web'), fresh());
    expect(res.ok).toBe(false);
    expect(res.result.content).toMatch(/dangerous tool/);
    expect(calls).toHaveLength(0);
    expect(ran.value).toBe(false);
  });

  it('a non-admin host-access GREEN tool: the policy prompt requires an admin answer', async () => {
    const { executor, registry, bus } = setup(capCfg());
    const approvals = new ApprovalService(bus);
    const flags: Array<boolean | undefined> = [];
    approvals.setHandler('cli', async (req) => { flags.push(req.requireAdmin); return true; });
    registry.register(payTool({ value: false }, { hostAccess: true }));
    await executor.execute(call('make_payment', { amount: 250 }), ctxFor(approvals, 'cli', 'user'), fresh());
    expect(flags).toEqual([true]);
  });

  it('a policy deny still wins over an approve rule for the same GREEN call', async () => {
    const cfg = ConfigSchema.parse({
      security: {
        policies: {
          builtins: false,
          rules: [
            { id: 'pay-cap', description: 'approve over 100', tool: '*pay*', effect: 'approve', maxAmountField: 'amount', maxAmount: 100 },
            { id: 'pay-hard', description: 'deny over 1000', tool: '*pay*', effect: 'deny', maxAmountField: 'amount', maxAmount: 1000 },
          ],
        },
      },
    });
    const { executor, registry, bus } = setup(cfg);
    const approvals = new ApprovalService(bus);
    let asked = 0;
    approvals.setHandler('cli', async () => { asked++; return true; });
    const ran = { value: false };
    registry.register(payTool(ran));
    const res = await executor.execute(call('make_payment', { amount: 5000 }), ctxFor(approvals), fresh());
    expect(res.ok).toBe(false);
    expect(res.result.content).toMatch(/pay-hard/);
    expect(asked).toBe(0);
    expect(ran.value).toBe(false);
  });

  it('policies.enabled=false switches the prompt off again (GREEN runs)', async () => {
    const cfg = capCfg();
    cfg.security.policies.enabled = false;
    const { executor, registry, bus } = setup(cfg);
    const approvals = new ApprovalService(bus);
    let asked = 0;
    approvals.setHandler('cli', async () => { asked++; return false; });
    const ran = { value: false };
    registry.register(payTool(ran));
    const res = await executor.execute(call('make_payment', { amount: 250 }), ctxFor(approvals), fresh());
    expect(res.ok).toBe(true);
    expect(asked).toBe(0);
  });
});
