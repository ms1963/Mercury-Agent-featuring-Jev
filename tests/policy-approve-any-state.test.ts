/**
 * v5.16.0 (GAPS §2br): a policy-as-code `approve` rule asks for EVERY risk class and traffic-light state.
 *
 * The required order in ToolExecutor.approve() is:
 *   1. policy deny blocks;
 *   2. policy approve always asks (GREEN, YELLOW, safe, moderate, dangerous);
 *   3. only otherwise does the existing risk / traffic-light / mode logic apply.
 *
 * v5.13.1 closed the GREEN case. These tests pin the residual paths that could pre-authorize a
 * policy-approve call for a non-green tool (codeExecution.approval=allow returned before the policy
 * verdict was consulted) and check the order, the admin 'deny' rule, the event/audit trail and that
 * calls the rule does not match keep their previous behaviour.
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
  type ToolContext,
  type ToolServices,
  type RunSecurityState,
  type MercuryConfig,
} from '@mercury/core';

function setup(cfg: MercuryConfig) {
  const bus = new EventBus();
  const registry = new ToolRegistry(cfg);
  const audit = { record: vi.fn() };
  const executor = new ToolExecutor(cfg, registry, new PolicyEngine(), bus, undefined, undefined, audit as never, new PolicyCodeEngine(cfg));
  const approvals = new ApprovalService(bus);
  return { bus, registry, executor, audit, approvals };
}

function tool(name: string, ran: { value: boolean }, opts: { risk?: 'safe' | 'moderate' | 'dangerous'; toolset?: string } = {}) {
  return defineTool({
    name,
    description: 'test tool',
    toolset: opts.toolset ?? 'test',
    risk: opts.risk ?? 'moderate',
    parameters: { type: 'object', properties: { amount: { type: 'number' } } },
    async execute() {
      ran.value = true;
      return { content: 'done' };
    },
  });
}

function ctxFor(approvals: ApprovalService, platform = 'cli'): ToolContext {
  return {
    principal: { userId: 'admin-1', username: 'admin', role: 'admin', kind: 'user', scopes: ['*'] },
    runId: 'run-' + Math.random().toString(36).slice(2),
    platform,
    workdir: '/tmp',
    depth: 0,
    services: {} as unknown as ToolServices,
    emit: () => {},
    requestApproval: (req) => approvals.request(req, { userId: 'admin-1', platform }),
    approvalAnswerable: () => approvals.isAnswerable(platform),
  };
}

const fresh = (): RunSecurityState => ({ untrustedSeen: false, userRequest: 'do it' });
const call = (name: string, args: Record<string, unknown>) => ({ id: 'c1', name, arguments: args });

/** A cap rule on every tool matching `*pay*` (built-ins off), plus any extra config. */
function cfgWith(extra: { approvals?: Record<string, unknown>; codeExecution?: Record<string, unknown>; deny?: boolean } = {}) {
  const rules: Array<Record<string, unknown>> = [
    { id: 'pay-cap', description: 'over 100 needs approval', tool: '*pay*', effect: 'approve', maxAmountField: 'amount', maxAmount: 100 },
  ];
  if (extra.deny) rules.push({ id: 'pay-hard', description: 'over 1000 is refused', tool: '*pay*', effect: 'deny', maxAmountField: 'amount', maxAmount: 1000 });
  return ConfigSchema.parse({
    tools: { approvals: extra.approvals ?? {}, ...(extra.codeExecution ? { codeExecution: extra.codeExecution } : {}) },
    security: { policies: { builtins: false, rules } },
  });
}

describe('policy approve asks for every risk class and state (v5.16.0, GAPS §2br)', () => {
  for (const risk of ['safe', 'moderate', 'dangerous'] as const) {
    it(`GREEN ${risk} tool: a matching approve rule asks; below the cap it runs without a prompt`, async () => {
      const { executor, registry, approvals } = setup(cfgWith());
      let asked = 0;
      approvals.setHandler('cli', async () => { asked++; return true; });
      const ran = { value: false };
      registry.register(tool('pay_' + risk, ran, { risk }));
      const below = await executor.execute(call('pay_' + risk, { amount: 10 }), ctxFor(approvals), fresh());
      expect(below.ok).toBe(true);
      expect(asked).toBe(0);
      const above = await executor.execute(call('pay_' + risk, { amount: 500 }), ctxFor(approvals), fresh());
      expect(above.ok).toBe(true);
      expect(asked).toBe(1);
    });
  }

  it('YELLOW tool: the prompt names the policy rule and the state; NO blocks the call', async () => {
    const { executor, registry, approvals } = setup(cfgWith({ approvals: { toolStates: { pay_y: 'yellow' } } }));
    const details: string[] = [];
    approvals.setHandler('cli', async (req) => { details.push(req.detail ?? ''); return false; });
    const ran = { value: false };
    registry.register(tool('pay_y', ran));
    const res = await executor.execute(call('pay_y', { amount: 500 }), ctxFor(approvals), fresh());
    expect(details).toHaveLength(1);
    expect(details[0]).toMatch(/pay-cap/);
    expect(details[0]).toMatch(/is yellow/);
    expect(res.ok).toBe(false);
    expect(ran.value).toBe(false);
  });

  it('codeExecution.approval=allow no longer pre-authorizes a policy-approve call (non-green code tool)', async () => {
    const cfg = cfgWith({ approvals: { toolStates: { pay_code: 'yellow' } }, codeExecution: { approval: 'allow' } });
    const { executor, registry, approvals } = setup(cfg);
    let asked = 0;
    approvals.setHandler('cli', async () => { asked++; return false; });
    const ran = { value: false };
    registry.register(tool('pay_code', ran, { toolset: 'code' }));
    const res = await executor.execute(call('pay_code', { amount: 500 }), ctxFor(approvals), fresh());
    expect(asked).toBe(1);
    expect(res.ok).toBe(false);
    expect(ran.value).toBe(false);
    // Unchanged when the rule does not match: 'allow' still pre-authorizes code execution.
    const below = await executor.execute(call('pay_code', { amount: 5 }), ctxFor(approvals), fresh());
    expect(below.ok).toBe(true);
    expect(asked).toBe(1);
  });

  it('approvals.mode=auto and permissionMode=yolo do not skip the policy prompt', async () => {
    const cfg = cfgWith({ approvals: { mode: 'auto', permissionMode: 'yolo' } });
    const { executor, registry, approvals } = setup(cfg);
    let asked = 0;
    approvals.setHandler('cli', async () => { asked++; return true; });
    registry.register(tool('pay_auto', { value: false }));
    const res = await executor.execute(call('pay_auto', { amount: 500 }), ctxFor(approvals), fresh());
    expect(asked).toBe(1);
    expect(res.ok).toBe(true);
  });

  it('policy deny is checked first: deny wins over approve without a prompt (YELLOW tool)', async () => {
    const { executor, registry, approvals } = setup(cfgWith({ deny: true, approvals: { toolStates: { pay_d: 'yellow' } } }));
    let asked = 0;
    approvals.setHandler('cli', async () => { asked++; return true; });
    const ran = { value: false };
    registry.register(tool('pay_d', ran));
    const res = await executor.execute(call('pay_d', { amount: 5000 }), ctxFor(approvals), fresh());
    expect(res.ok).toBe(false);
    expect(res.result.content).toMatch(/pay-hard/);
    expect(asked).toBe(0);
    expect(ran.value).toBe(false);
  });

  it("an admin 'deny' approval rule still blocks a policy-approve call without asking", async () => {
    const cfg = cfgWith({ approvals: { rules: [{ tool: 'pay_r', decision: 'deny', appliesTo: 'all' }] } });
    const { executor, registry, approvals } = setup(cfg);
    let asked = 0;
    approvals.setHandler('cli', async () => { asked++; return true; });
    registry.register(tool('pay_r', { value: false }));
    const res = await executor.execute(call('pay_r', { amount: 500 }), ctxFor(approvals), fresh());
    expect(res.ok).toBe(false);
    expect(res.result.content).toMatch(/admin 'deny' rule/);
    expect(asked).toBe(0);
  });

  it('emits policy.approval with the real state and writes policy.approve to the audit log', async () => {
    const { executor, registry, approvals, bus, audit } = setup(cfgWith({ approvals: { toolStates: { pay_e: 'yellow' } } }));
    const events: Array<Record<string, unknown>> = [];
    bus.on('policy.approval', (e) => { events.push(e.data as Record<string, unknown>); });
    approvals.setHandler('cli', async () => true);
    registry.register(tool('pay_e', { value: false }));
    await executor.execute(call('pay_e', { amount: 500 }), ctxFor(approvals), fresh());
    expect(events).toEqual([expect.objectContaining({ tool: 'pay_e', rule: 'pay-cap', state: 'yellow' })]);
    const entry = audit.record.mock.calls.find((c) => c[1] === 'policy.approve');
    expect(entry?.[3]).toMatchObject({ rule: 'pay-cap', state: 'yellow' });
  });

  it('nobody to answer + unattended=deny refuses a YELLOW policy-approve call', async () => {
    const { executor, registry, approvals } = setup(cfgWith({ approvals: { unattended: 'deny', toolStates: { pay_u: 'yellow' } } }));
    const ran = { value: false };
    registry.register(tool('pay_u', ran));
    const res = await executor.execute(call('pay_u', { amount: 500 }), ctxFor(approvals, 'web'), fresh());
    expect(res.ok).toBe(false);
    expect(res.result.content).toMatch(/unattended=deny/);
    expect(ran.value).toBe(false);
  });
});
