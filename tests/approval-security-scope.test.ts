/**
 * v5.6.0 security-scope guardrail (tools.approvals.gatedScope).
 *
 * Proves the new default behaviour: a tool an admin has ENABLED runs WITHOUT an approval prompt
 * UNLESS it is security-relevant (executes code/scripts/python via toolsets code/exec/process,
 * is the `terminal` toolset, or touches OS/host functions via hostAccess). Hard invariants are
 * preserved: the prompt-injection safety net (untrusted-derived sensitive calls) still routes to
 * the gate, and an admin 'deny'/'ask' rule still wins over the convenience default.
 *
 * All deterministic: the smart gate is a local stub (no network LLM).
 */
import { describe, it, expect, vi } from 'vitest';
import {
  ConfigSchema,
  EventBus,
  PolicyEngine,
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

// ---- helpers --------------------------------------------------------------------------------

const principal = (role: 'admin' | 'user' = 'user'): Principal => ({
  userId: role === 'admin' ? 'admin-1' : 'user-1',
  username: role,
  role,
  kind: 'user',
  scopes: ['*'],
});

function gateStub(verdict: { approve: boolean; probability?: number }) {
  const calls: Array<{ tool: string }> = [];
  const judgment = {
    gateToolCall: vi.fn(async (input: { tool: string }) => {
      calls.push({ tool: input.tool });
      return { approve: verdict.approve, probability: verdict.probability ?? (verdict.approve ? 0.9 : 0.1) };
    }),
  } as unknown as Judgment;
  return { judgment, calls };
}

function makeExecutor(cfg: MercuryConfig, judgment?: Judgment) {
  const bus = new EventBus();
  const registry = new ToolRegistry(cfg);
  const policy = new PolicyEngine();
  const executor = new ToolExecutor(cfg, registry, policy, bus, judgment, undefined, undefined);
  return { bus, registry, policy, executor };
}

/** A dangerous NON-execution tool (ordinary toolset, no hostAccess) — NOT security-relevant. */
function dangerousNonSecTool(ran: { value: boolean }) {
  return defineTool({
    name: 'danger_do',
    description: 'dangerous but non-execution tool',
    toolset: 'test',
    risk: 'dangerous',
    parameters: { type: 'object', properties: { x: { type: 'string' } } },
    async execute() {
      ran.value = true;
      return { content: 'ok' };
    },
  });
}

/** A moderate NON-execution tool requiring per-call approval; optionally sensitive. */
function sensitiveNonSecTool(ran: { value: boolean }, sensitive = false) {
  return defineTool({
    name: 'mod_act',
    description: 'moderate non-execution tool needing approval',
    toolset: 'test',
    risk: 'moderate',
    sensitive,
    parameters: { type: 'object', properties: { x: { type: 'string' } } },
    needsApproval: () => 'needs approval',
    async execute() {
      ran.value = true;
      return { content: 'ok' };
    },
  });
}

/** A code-execution tool (toolset 'exec') — security-relevant. */
function execTool(ran: { value: boolean }) {
  return defineTool({
    name: 'run_python_test',
    description: 'runs code',
    toolset: 'exec',
    risk: 'dangerous',
    parameters: { type: 'object', properties: { code: { type: 'string' } } },
    async execute() {
      ran.value = true;
      return { content: 'ran' };
    },
  });
}

/** A host-access tool (OS functions) — security-relevant. */
function hostTool(ran: { value: boolean }) {
  return defineTool({
    name: 'host_do',
    description: 'touches the host',
    toolset: 'coding',
    risk: 'moderate',
    hostAccess: true,
    parameters: { type: 'object', properties: { x: { type: 'string' } } },
    async execute() {
      ran.value = true;
      return { content: 'ok' };
    },
  });
}

function ctxFor(opts: { platform: string; approvals: ApprovalService; role?: 'admin' | 'user' }): ToolContext {
  return {
    principal: principal(opts.role ?? 'user'),
    runId: 'run-' + Math.random().toString(36).slice(2),
    platform: opts.platform,
    workdir: '/tmp',
    depth: 0,
    services: {} as unknown as ToolServices,
    emit: () => {},
    requestApproval: (req) => opts.approvals.request(req, { userId: (opts.role ?? 'user') === 'admin' ? 'admin-1' : 'user-1', platform: opts.platform }),
    approvalAnswerable: () => opts.approvals.isAnswerable(opts.platform),
  };
}

const freshState = (untrusted = false): RunSecurityState => ({ untrustedSeen: untrusted, userRequest: 'please do the thing' });
const call = (name: string, args: Record<string, unknown> = { x: '1' }) => ({ id: 'c1', name, arguments: args });

// ---------------------------------------------------------------------------------------------

describe("gatedScope='security' (v5.6.0 default)", () => {
  it('(a) an enabled NON-security dangerous tool runs WITHOUT an approval prompt', async () => {
    const cfg = ConfigSchema.parse({}); // gatedScope defaults to 'security'
    const { executor, registry, bus } = makeExecutor(cfg);
    const approvals = new ApprovalService(bus);
    let asked = 0;
    approvals.setHandler('cli', async () => { asked++; return true; });
    const ran = { value: false };
    registry.register(dangerousNonSecTool(ran));
    const res = await executor.execute(call('danger_do'), ctxFor({ platform: 'cli', approvals }), freshState());
    expect(res.ok).toBe(true);
    expect(ran.value).toBe(true);
    expect(asked).toBe(0); // never routed to the human — auto-approved
  });

  it('(a2) an enabled NON-security sensitive/needsApproval tool also runs without a prompt', async () => {
    const cfg = ConfigSchema.parse({});
    const { executor, registry, bus } = makeExecutor(cfg);
    const approvals = new ApprovalService(bus);
    let asked = 0;
    approvals.setHandler('cli', async () => { asked++; return true; });
    const ran = { value: false };
    registry.register(sensitiveNonSecTool(ran));
    const res = await executor.execute(call('mod_act'), ctxFor({ platform: 'cli', approvals }), freshState());
    expect(res.ok).toBe(true);
    expect(ran.value).toBe(true);
    expect(asked).toBe(0);
  });

  it('(b) a code-execution tool STILL requires approval', async () => {
    // The admin has ENABLED the exec toolset in the Tools & MCP panel (it is opt-in, OFF by default).
    // Even so, because it is security-relevant, the code-execution gate still forces the prompt.
    const cfg = ConfigSchema.parse({ tools: { toolsets: { exec: true } } }); // codeExecution.approval defaults to 'ask'
    const { executor, registry, bus } = makeExecutor(cfg);
    const approvals = new ApprovalService(bus);
    let asked = 0;
    approvals.setHandler('cli', async () => { asked++; return false; }); // human denies
    const ran = { value: false };
    registry.register(execTool(ran));
    const res = await executor.execute(call('run_python_test', { code: 'print(1)' }), ctxFor({ platform: 'cli', approvals }), freshState());
    expect(res.ok).toBe(false);
    expect(ran.value).toBe(false);
    expect(asked).toBe(1); // approval was required
  });

  it('(b2) a hostAccess (OS) tool STILL requires an admin approval for a non-admin', async () => {
    const cfg = ConfigSchema.parse({});
    const { executor, registry, bus } = makeExecutor(cfg);
    const approvals = new ApprovalService(bus);
    let asked = 0;
    approvals.setHandler('cli', async () => { asked++; return false; });
    const ran = { value: false };
    registry.register(hostTool(ran));
    const res = await executor.execute(call('host_do'), ctxFor({ platform: 'cli', approvals }), freshState());
    expect(res.ok).toBe(false);
    expect(ran.value).toBe(false);
    expect(asked).toBe(1);
  });

  it('(c) an untrusted-derived sensitive NON-security call still goes through the gate', async () => {
    const cfg = ConfigSchema.parse({ tools: { approvals: { mode: 'auto' } } });
    const { judgment, calls } = gateStub({ approve: false }); // gate rejects
    const { executor, registry, bus } = makeExecutor(cfg, judgment);
    const approvals = new ApprovalService(bus);
    const ran = { value: false };
    registry.register(sensitiveNonSecTool(ran, /* sensitive */ true));
    const res = await executor.execute(call('mod_act'), ctxFor({ platform: 'web', approvals }), freshState(/* untrusted */ true));
    expect(res.ok).toBe(false);
    expect(ran.value).toBe(false);
    expect(calls.length).toBe(1); // guardrail did NOT auto-approve — the gate was consulted
  });

  it('(e) an admin DENY rule still wins over the convenience default', async () => {
    const cfg = ConfigSchema.parse({ tools: { approvals: { rules: [{ toolset: 'test', decision: 'deny' }] } } });
    const { executor, registry, bus } = makeExecutor(cfg);
    const approvals = new ApprovalService(bus);
    approvals.setHandler('cli', async () => true); // even a willing approver cannot override deny
    const ran = { value: false };
    registry.register(dangerousNonSecTool(ran));
    const res = await executor.execute(call('danger_do'), ctxFor({ platform: 'cli', approvals }), freshState());
    expect(res.ok).toBe(false);
    expect(ran.value).toBe(false);
  });

  it("(e2) an admin ASK rule still forces a prompt for a NON-security tool", async () => {
    const cfg = ConfigSchema.parse({ tools: { approvals: { rules: [{ toolset: 'test', decision: 'ask' }] } } });
    const { executor, registry, bus } = makeExecutor(cfg);
    const approvals = new ApprovalService(bus);
    let asked = 0;
    approvals.setHandler('cli', async () => { asked++; return false; }); // human denies the forced prompt
    const ran = { value: false };
    registry.register(dangerousNonSecTool(ran));
    const res = await executor.execute(call('danger_do'), ctxFor({ platform: 'cli', approvals }), freshState());
    expect(res.ok).toBe(false);
    expect(ran.value).toBe(false);
    expect(asked).toBe(1); // the admin's standing 'ask' forced the prompt
  });
});

describe("gatedScope='all' (legacy)", () => {
  it('(d) restores legacy prompting for a dangerous NON-execution tool', async () => {
    const cfg = ConfigSchema.parse({ tools: { approvals: { gatedScope: 'all' } } });
    const { executor, registry, bus } = makeExecutor(cfg);
    const approvals = new ApprovalService(bus);
    let asked = 0;
    approvals.setHandler('cli', async () => { asked++; return false; }); // human denies
    const ran = { value: false };
    registry.register(dangerousNonSecTool(ran));
    const res = await executor.execute(call('danger_do'), ctxFor({ platform: 'cli', approvals }), freshState());
    expect(res.ok).toBe(false);
    expect(ran.value).toBe(false);
    expect(asked).toBe(1); // legacy scope routed the dangerous tool to approval
  });
});
