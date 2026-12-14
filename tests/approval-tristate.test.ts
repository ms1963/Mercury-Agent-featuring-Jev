/**
 * v5.6.1 per-tool traffic-light approval model (tools.approvals.toolStates), replacing the
 * retired v5.6.0 gatedScope guardrail.
 *
 * Proves the tri-state semantics enforced in the tool executor's approval pipeline:
 *   GREEN  = the agent may always call the tool without an approval prompt (discretionary reasons
 *            cleared; the code-execution gate bypassed for a deliberate green override).
 *   YELLOW = every call is routed to a human for approval, regardless of mode/rules.
 *   RED    = the tool can never be called; every call is denied outright.
 * Defaults: RED for the `exec` toolset and for `delete_file`; GREEN for every other tool.
 *
 * Hard invariants preserved and NOT weakened by GREEN: the prompt-injection safety net (an
 * untrusted-derived sensitive call) still routes to the gate; the non-admin host-access boundary
 * still applies; an admin 'deny'/'ask' rule still wins.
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
  defaultToolState,
  effectiveToolState,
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

/** A dangerous ORDINARY tool (ordinary toolset, no hostAccess) — GREEN by default. */
function dangerousTool(ran: { value: boolean }) {
  return defineTool({
    name: 'danger_do',
    description: 'dangerous ordinary tool',
    toolset: 'test',
    risk: 'dangerous',
    parameters: { type: 'object', properties: { x: { type: 'string' } } },
    async execute() {
      ran.value = true;
      return { content: 'ok' };
    },
  });
}

/** A moderate ORDINARY tool requiring per-call approval; optionally sensitive. */
function sensitiveTool(ran: { value: boolean }, sensitive = false) {
  return defineTool({
    name: 'mod_act',
    description: 'moderate ordinary tool needing approval',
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

/** A code-execution tool (toolset 'exec') — RED by default. */
function execTool(ran: { value: boolean }) {
  return defineTool({
    name: 'run_python_test',
    description: 'runs code',
    toolset: 'exec',
    risk: 'dangerous',
    sensitive: true,
    parameters: { type: 'object', properties: { code: { type: 'string' } } },
    async execute() {
      ran.value = true;
      return { content: 'ran' };
    },
  });
}

/** A delete_file tool (toolset 'files') — RED by default (destructive file tool). */
function deleteFileTool(ran: { value: boolean }) {
  return defineTool({
    name: 'delete_file',
    description: 'deletes a file',
    toolset: 'files',
    risk: 'dangerous',
    parameters: { type: 'object', properties: { path: { type: 'string' } } },
    async execute() {
      ran.value = true;
      return { content: 'deleted' };
    },
  });
}

/** A host-access tool (OS functions). GREEN by default, but the non-admin host boundary still gates it. */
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

describe('effectiveToolState / defaultToolState', () => {
  it('defaults the exec toolset and delete_file to red, everything else to green', () => {
    expect(defaultToolState({ name: 'run_python', toolset: 'exec' })).toBe('red');
    expect(defaultToolState({ name: 'delete_file', toolset: 'files' })).toBe('red');
    expect(defaultToolState({ name: 'read_file', toolset: 'files' })).toBe('green');
    expect(defaultToolState({ name: 'anything', toolset: 'test' })).toBe('green');
  });
  it('an explicit admin override beats the computed default', () => {
    const cfg = ConfigSchema.parse({ tools: { approvals: { toolStates: { run_python: 'green', danger_do: 'red' } } } });
    expect(effectiveToolState({ name: 'run_python', toolset: 'exec' }, cfg)).toBe('green');
    expect(effectiveToolState({ name: 'danger_do', toolset: 'test' }, cfg)).toBe('red');
    expect(effectiveToolState({ name: 'other', toolset: 'test' }, cfg)).toBe('green'); // default
  });
});

describe('GREEN (default for ordinary tools)', () => {
  it('a dangerous ordinary tool runs WITHOUT an approval prompt', async () => {
    const cfg = ConfigSchema.parse({});
    const { executor, registry, bus } = makeExecutor(cfg);
    const approvals = new ApprovalService(bus);
    let asked = 0;
    approvals.setHandler('cli', async () => { asked++; return true; });
    const ran = { value: false };
    registry.register(dangerousTool(ran));
    const res = await executor.execute(call('danger_do'), ctxFor({ platform: 'cli', approvals }), freshState());
    expect(res.ok).toBe(true);
    expect(ran.value).toBe(true);
    expect(asked).toBe(0);
  });

  it('a needsApproval ordinary tool also runs without a prompt', async () => {
    const cfg = ConfigSchema.parse({});
    const { executor, registry, bus } = makeExecutor(cfg);
    const approvals = new ApprovalService(bus);
    let asked = 0;
    approvals.setHandler('cli', async () => { asked++; return true; });
    const ran = { value: false };
    registry.register(sensitiveTool(ran));
    const res = await executor.execute(call('mod_act'), ctxFor({ platform: 'cli', approvals }), freshState());
    expect(res.ok).toBe(true);
    expect(ran.value).toBe(true);
    expect(asked).toBe(0);
  });
});

describe('RED (default for exec + delete_file)', () => {
  it('an enabled exec tool is denied outright (no prompt)', async () => {
    // The admin ENABLED the exec toolset (opt-in, OFF by default) so the call reaches the approval
    // pipeline; it is still RED by default, so it is denied before any human prompt.
    const cfg = ConfigSchema.parse({ tools: { toolsets: { exec: true } } });
    const { executor, registry, bus } = makeExecutor(cfg);
    const approvals = new ApprovalService(bus);
    let asked = 0;
    approvals.setHandler('cli', async () => { asked++; return true; });
    const ran = { value: false };
    registry.register(execTool(ran));
    const res = await executor.execute(call('run_python_test', { code: 'print(1)' }), ctxFor({ platform: 'cli', approvals }), freshState());
    expect(res.ok).toBe(false);
    expect(ran.value).toBe(false);
    expect(asked).toBe(0);
    expect(res.result.content.toLowerCase()).toContain('blocked');
  });

  it('delete_file is denied outright by default', async () => {
    const cfg = ConfigSchema.parse({});
    const { executor, registry, bus } = makeExecutor(cfg);
    const approvals = new ApprovalService(bus);
    approvals.setHandler('cli', async () => true);
    const ran = { value: false };
    registry.register(deleteFileTool(ran));
    const res = await executor.execute(call('delete_file', { path: '/tmp/x' }), ctxFor({ platform: 'cli', approvals }), freshState());
    expect(res.ok).toBe(false);
    expect(ran.value).toBe(false);
  });

  it('an explicit RED override blocks an otherwise-green ordinary tool', async () => {
    const cfg = ConfigSchema.parse({ tools: { approvals: { toolStates: { danger_do: 'red' } } } });
    const { executor, registry, bus } = makeExecutor(cfg);
    const approvals = new ApprovalService(bus);
    approvals.setHandler('cli', async () => true);
    const ran = { value: false };
    registry.register(dangerousTool(ran));
    const res = await executor.execute(call('danger_do'), ctxFor({ platform: 'cli', approvals }), freshState());
    expect(res.ok).toBe(false);
    expect(ran.value).toBe(false);
  });
});

describe('YELLOW (always routes to a human)', () => {
  it('a yellow ordinary tool is approved only after the human says yes', async () => {
    const cfg = ConfigSchema.parse({ tools: { approvals: { mode: 'auto', toolStates: { danger_do: 'yellow' } } } });
    const { executor, registry, bus } = makeExecutor(cfg);
    const approvals = new ApprovalService(bus);
    let asked = 0;
    approvals.setHandler('cli', async () => { asked++; return true; });
    const ran = { value: false };
    registry.register(dangerousTool(ran));
    const res = await executor.execute(call('danger_do'), ctxFor({ platform: 'cli', approvals }), freshState());
    expect(res.ok).toBe(true);
    expect(ran.value).toBe(true);
    expect(asked).toBe(1); // auto mode did NOT fast-path a yellow tool
  });

  it('a yellow ordinary tool is denied when the human says no', async () => {
    const cfg = ConfigSchema.parse({ tools: { approvals: { mode: 'auto', toolStates: { danger_do: 'yellow' } } } });
    const { executor, registry, bus } = makeExecutor(cfg);
    const approvals = new ApprovalService(bus);
    let asked = 0;
    approvals.setHandler('cli', async () => { asked++; return false; });
    const ran = { value: false };
    registry.register(dangerousTool(ran));
    const res = await executor.execute(call('danger_do'), ctxFor({ platform: 'cli', approvals }), freshState());
    expect(res.ok).toBe(false);
    expect(ran.value).toBe(false);
    expect(asked).toBe(1);
  });
});

describe('explicit GREEN override lets an admin run a default-red exec tool', () => {
  it('green + exec enabled + admin caller runs without a prompt', async () => {
    const cfg = ConfigSchema.parse({ tools: { toolsets: { exec: true }, approvals: { toolStates: { run_python_test: 'green' } } } });
    const { executor, registry, bus } = makeExecutor(cfg);
    const approvals = new ApprovalService(bus);
    let asked = 0;
    approvals.setHandler('cli', async () => { asked++; return true; });
    const ran = { value: false };
    registry.register(execTool(ran));
    const res = await executor.execute(call('run_python_test', { code: 'print(1)' }), ctxFor({ platform: 'cli', approvals, role: 'admin' }), freshState());
    expect(res.ok).toBe(true);
    expect(ran.value).toBe(true);
    expect(asked).toBe(0); // green bypassed the code-execution gate for the admin's deliberate choice
  });
});

describe('hard invariants preserved (GREEN does not weaken them)', () => {
  it('an untrusted-derived sensitive GREEN call still goes through the gate', async () => {
    const cfg = ConfigSchema.parse({ tools: { approvals: { mode: 'auto' } } }); // mod_act is green by default
    const { judgment, calls } = gateStub({ approve: false }); // gate rejects
    const { executor, registry, bus } = makeExecutor(cfg, judgment);
    const approvals = new ApprovalService(bus);
    const ran = { value: false };
    registry.register(sensitiveTool(ran, /* sensitive */ true));
    const res = await executor.execute(call('mod_act'), ctxFor({ platform: 'web', approvals }), freshState(/* untrusted */ true));
    expect(res.ok).toBe(false);
    expect(ran.value).toBe(false);
    expect(calls.length).toBe(1); // green did NOT auto-approve — the injection safety net held
  });

  it('a non-admin host-access GREEN tool still needs an admin approval', async () => {
    const cfg = ConfigSchema.parse({}); // host_do is green by default
    const { executor, registry, bus } = makeExecutor(cfg);
    const approvals = new ApprovalService(bus);
    let asked = 0;
    approvals.setHandler('cli', async () => { asked++; return false; });
    const ran = { value: false };
    registry.register(hostTool(ran));
    const res = await executor.execute(call('host_do'), ctxFor({ platform: 'cli', approvals }), freshState());
    expect(res.ok).toBe(false);
    expect(ran.value).toBe(false);
    expect(asked).toBe(1); // the non-admin host-access boundary still gated the green tool
  });

  it('an admin host-access GREEN tool runs without a prompt (boundary does not apply to admins)', async () => {
    const cfg = ConfigSchema.parse({});
    const { executor, registry, bus } = makeExecutor(cfg);
    const approvals = new ApprovalService(bus);
    let asked = 0;
    approvals.setHandler('cli', async () => { asked++; return true; });
    const ran = { value: false };
    registry.register(hostTool(ran));
    const res = await executor.execute(call('host_do'), ctxFor({ platform: 'cli', approvals, role: 'admin' }), freshState());
    expect(res.ok).toBe(true);
    expect(ran.value).toBe(true);
    expect(asked).toBe(0);
  });

  it('an admin DENY rule still wins over a GREEN default', async () => {
    const cfg = ConfigSchema.parse({ tools: { approvals: { rules: [{ toolset: 'test', decision: 'deny' }] } } });
    const { executor, registry, bus } = makeExecutor(cfg);
    const approvals = new ApprovalService(bus);
    approvals.setHandler('cli', async () => true);
    const ran = { value: false };
    registry.register(dangerousTool(ran));
    const res = await executor.execute(call('danger_do'), ctxFor({ platform: 'cli', approvals }), freshState());
    expect(res.ok).toBe(false);
    expect(ran.value).toBe(false);
  });

  it('an admin ASK rule still forces a prompt for a GREEN default tool', async () => {
    const cfg = ConfigSchema.parse({ tools: { approvals: { rules: [{ toolset: 'test', decision: 'ask' }] } } });
    const { executor, registry, bus } = makeExecutor(cfg);
    const approvals = new ApprovalService(bus);
    let asked = 0;
    approvals.setHandler('cli', async () => { asked++; return false; });
    const ran = { value: false };
    registry.register(dangerousTool(ran));
    const res = await executor.execute(call('danger_do'), ctxFor({ platform: 'cli', approvals }), freshState());
    expect(res.ok).toBe(false);
    expect(ran.value).toBe(false);
    expect(asked).toBe(1); // the admin's standing 'ask' overrode the green convenience default
  });
});
