/**
 * Code-execution approval gate (feature a, v5.5.0). When Mercury's own agent invokes a code-running
 * tool (toolsets code/exec/process) the user must approve it inline unless an admin set the
 * policy to allow/deny. Exercised end-to-end through ToolExecutor.execute():
 *  - tools.codeExecution.approval = 'allow' runs without a prompt (for a non-tainted call);
 *  - 'deny' blocks the call and never runs it;
 *  - 'ask' (default) forces the human approval path even in auto/smart mode, honouring the decision;
 *  - the approval request carries kind:'code' + the longer timeout so the web UI can render the code;
 *  - the reported bug fix: web is API-answerable by default, so a web approval WAITS for the human
 *    instead of being denied by the unattended fast-path.
 */
import { describe, it, expect } from 'vitest';
import {
  ConfigSchema,
  EventBus,
  PolicyEngine,
  ToolRegistry,
  ToolExecutor,
  ApprovalService,
  CODE_EXEC_TOOLSETS,
  defineTool,
  type ToolContext,
  type ToolServices,
  type RunSecurityState,
  type Principal,
  type MercuryConfig,
  type ApprovalRequest,
} from '@mercury/core';

const principal = (role: 'admin' | 'user' = 'user'): Principal => ({
  userId: role === 'admin' ? 'admin-1' : 'user-1',
  username: role,
  role,
  kind: 'user',
  scopes: ['*'],
});

function makeExecutor(cfg: MercuryConfig) {
  const bus = new EventBus();
  const registry = new ToolRegistry(cfg);
  const policy = new PolicyEngine();
  const executor = new ToolExecutor(cfg, registry, policy, bus, undefined, undefined, undefined);
  return { bus, registry, policy, executor };
}

/** A code-running tool (toolset 'code') that records whether it actually ran. Not hostAccess so the
 *  only gate under test is the code-execution policy. */
function codeTool(ran: { value: boolean }) {
  return defineTool({
    name: 'execute_code_test',
    description: 'test code-execution tool',
    toolset: 'code',
    risk: 'moderate',
    sensitive: true,
    parameters: { type: 'object', properties: { code: { type: 'string' } } },
    async execute() {
      ran.value = true;
      return { content: 'ran code' };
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

const freshState = (untrusted = false): RunSecurityState => ({ untrustedSeen: untrusted, userRequest: 'run some code' });
const call = (name: string, args: Record<string, unknown> = { code: 'print(1)' }) => ({ id: 'c1', name, arguments: args });

describe('code-execution toolset set', () => {
  it('covers the code-running toolsets', () => {
    expect([...CODE_EXEC_TOOLSETS].sort()).toEqual(['code', 'exec', 'process']);
  });
});

describe('tools.codeExecution.approval policy', () => {
  it("'allow' runs code without prompting (non-tainted)", async () => {
    const cfg = ConfigSchema.parse({ tools: { codeExecution: { approval: 'allow' } } });
    const { executor, registry, bus } = makeExecutor(cfg);
    const approvals = new ApprovalService(bus); // no handler — should not be consulted
    const ran = { value: false };
    registry.register(codeTool(ran));
    const res = await executor.execute(call('execute_code_test'), ctxFor({ platform: 'web', approvals }), freshState());
    // No handler was registered, yet the code ran: 'allow' pre-authorized it without any prompt.
    expect(res.ok).toBe(true);
    expect(ran.value).toBe(true);
  });

  it("'deny' blocks code and never runs it", async () => {
    const cfg = ConfigSchema.parse({ tools: { codeExecution: { approval: 'deny' }, approvals: { toolStates: { execute_code_test: 'yellow' } } } });
    const { executor, registry, bus } = makeExecutor(cfg);
    const approvals = new ApprovalService(bus);
    const ran = { value: false };
    registry.register(codeTool(ran));
    const res = await executor.execute(call('execute_code_test'), ctxFor({ platform: 'web', approvals }), freshState());
    expect(res.ok).toBe(false);
    expect(ran.value).toBe(false);
    expect(res.result.content).toMatch(/disabled/i);
  });

  it("'ask' (default) forces the human approval path and honours APPROVE", async () => {
    const cfg = ConfigSchema.parse({ tools: { approvals: { toolStates: { execute_code_test: 'yellow' } } } }); // ask is the default
    expect(cfg.tools.codeExecution.approval).toBe('ask');
    const { executor, registry, bus } = makeExecutor(cfg);
    const approvals = new ApprovalService(bus);
    let seen: ApprovalRequest | undefined;
    approvals.setHandler('cli', async (req) => {
      seen = req;
      return true; // human approves
    });
    const ran = { value: false };
    registry.register(codeTool(ran));
    const res = await executor.execute(call('execute_code_test'), ctxFor({ platform: 'cli', approvals }), freshState());
    expect(res.ok).toBe(true);
    expect(ran.value).toBe(true);
    // The request is tagged as code so the UI renders a code card, with the longer review window.
    expect(seen?.kind).toBe('code');
    expect(seen?.timeoutMs).toBe(cfg.tools.codeExecution.timeoutMs);
  });

  it("'ask' honours DENY (code never runs)", async () => {
    const cfg = ConfigSchema.parse({ tools: { approvals: { toolStates: { execute_code_test: 'yellow' } } } });
    const { executor, registry, bus } = makeExecutor(cfg);
    const approvals = new ApprovalService(bus);
    approvals.setHandler('cli', async () => false); // human denies
    const ran = { value: false };
    registry.register(codeTool(ran));
    const res = await executor.execute(call('execute_code_test'), ctxFor({ platform: 'cli', approvals }), freshState());
    expect(res.ok).toBe(false);
    expect(ran.value).toBe(false);
  });

  it("'ask' forces a prompt even in auto approvals mode (does not silently run)", async () => {
    const cfg = ConfigSchema.parse({ tools: { approvals: { mode: 'auto', toolStates: { execute_code_test: 'yellow' } } } });
    const { executor, registry, bus } = makeExecutor(cfg);
    const approvals = new ApprovalService(bus);
    let asked = false;
    approvals.setHandler('cli', async () => {
      asked = true;
      return true;
    });
    const ran = { value: false };
    registry.register(codeTool(ran));
    const res = await executor.execute(call('execute_code_test'), ctxFor({ platform: 'cli', approvals }), freshState());
    expect(asked).toBe(true);
    expect(res.ok).toBe(true);
    expect(ran.value).toBe(true);
  });
});

describe('web is API-answerable by default (reported bug fix)', () => {
  it('a code approval on web with no interactive handler is answerable (waits) and honours the API resolve', async () => {
    const cfg = ConfigSchema.parse({ tools: { approvals: { toolStates: { execute_code_test: 'yellow' } } } });
    // Build the approval service exactly as the runtime does, from the config default.
    const approvals = new ApprovalService(new EventBus(), { apiAnswerablePlatforms: cfg.tools.approvals.apiAnswerablePlatforms });
    expect(approvals.isAnswerable('web')).toBe(true);

    const { executor, registry, bus } = makeExecutor(cfg);
    const approvals2 = new ApprovalService(bus, { apiAnswerablePlatforms: cfg.tools.approvals.apiAnswerablePlatforms });
    const ran = { value: false };
    registry.register(codeTool(ran));
    const ctx = ctxFor({ platform: 'web', approvals: approvals2 });
    // Start the call; it should WAIT (not fast-deny). Resolve it via the API path a tick later.
    const p = executor.execute(call('execute_code_test'), ctx, freshState());
    await new Promise((r) => setTimeout(r, 20));
    const pend = approvals2.list('user-1');
    expect(pend.length).toBe(1);
    approvals2.resolveAs(pend[0]!.id, true, { userId: 'user-1', role: 'user' } as Principal);
    const res = await p;
    expect(res.ok).toBe(true);
    expect(ran.value).toBe(true);
  });
});
