/**
 * Feature A — per-tool enable/disable on top of per-category (toolset) control.
 * Covers the registry precedence rules (disabled > allowedToolsets > enabled > category),
 * the setToolEnabled bookkeeping, toolStates() reporting, and dispatch-time enforcement.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ConfigSchema, ToolRegistry, defineTool, type AnyTool, type Principal } from '@mercury/core';
import { directToolContext } from '@mercury/runtime';
import { makeMercury } from './helpers.js';

const dummy = (name: string, toolset: string): AnyTool =>
  defineTool({ name, description: `dummy ${name}`, toolset, risk: 'safe', parameters: { type: 'object', properties: {} }, async execute() { return 'ok'; } });

function freshRegistry(): ToolRegistry {
  const cfg = ConfigSchema.parse({});
  const reg = new ToolRegistry(cfg);
  reg.register(dummy('alpha_one', 'alpha'));
  reg.register(dummy('alpha_two', 'alpha'));
  return reg;
}

describe('per-tool enablement precedence', () => {
  it('disables a single tool while its category stays enabled', () => {
    const reg = freshRegistry();
    reg.setToolEnabled('alpha_one', false);
    expect(reg.isEnabled(reg.get('alpha_one')!)).toBe(false);
    expect(reg.isEnabled(reg.get('alpha_two')!)).toBe(true); // sibling unaffected
    expect(reg.toolsetEnabled('alpha')).toBe(true); // category still on
    const state = reg.toolStates().find((s) => s.name === 'alpha_one')!;
    expect(state).toMatchObject({ enabled: false, toolsetEnabled: true, via: 'tool-off' });
  });

  it('enables a single tool whose category is disabled', () => {
    const reg = freshRegistry();
    reg.setToolsetEnabled('alpha', false);
    expect(reg.isEnabled(reg.get('alpha_one')!)).toBe(false); // category off → off
    reg.setToolEnabled('alpha_one', true);
    expect(reg.isEnabled(reg.get('alpha_one')!)).toBe(true); // explicit ON overrides category off
    expect(reg.isEnabled(reg.get('alpha_two')!)).toBe(false); // sibling still off with the category
    const state = reg.toolStates().find((s) => s.name === 'alpha_one')!;
    expect(state).toMatchObject({ enabled: true, toolsetEnabled: false, via: 'tool-on' });
  });

  it('disabled wins over enabled when a tool is in both lists', () => {
    const cfg = ConfigSchema.parse({ tools: { enabled: ['alpha_one'], disabled: ['alpha_one'] } });
    const reg = new ToolRegistry(cfg);
    reg.register(dummy('alpha_one', 'alpha'));
    expect(reg.isEnabled(reg.get('alpha_one')!)).toBe(false);
  });

  it('allowedToolsets scope is a whitelist that overrides a per-tool ON', () => {
    const reg = freshRegistry();
    reg.setToolsetEnabled('alpha', false);
    reg.setToolEnabled('alpha_one', true); // explicit ON
    // A run scoped to only "beta" must not see alpha_one even though it is explicitly enabled.
    expect(reg.isEnabled(reg.get('alpha_one')!, undefined, ['beta'])).toBe(false);
    // Scoped to its own toolset, it is visible.
    expect(reg.isEnabled(reg.get('alpha_one')!, undefined, ['alpha'])).toBe(true);
  });

  it('exec toolset is disabled by default (DEFAULT_OFF)', () => {
    const cfg = ConfigSchema.parse({});
    const reg = new ToolRegistry(cfg);
    reg.register(dummy('run_demo', 'exec'));
    expect(reg.toolsetEnabled('exec')).toBe(false);
    expect(reg.isEnabled(reg.get('run_demo')!)).toBe(false);
    reg.setToolEnabled('run_demo', true); // opt a single exec tool back on
    expect(reg.isEnabled(reg.get('run_demo')!)).toBe(true);
  });
});

describe('dispatch-time enforcement', () => {
  let ctx: Awaited<ReturnType<typeof makeMercury>>;
  let p: Principal;
  beforeAll(async () => {
    ctx = await makeMercury({}, { startServices: true });
    p = await ctx.m.localPrincipal();
  });
  afterAll(() => ctx.close());

  it('a disabled tool is refused by the executor even when its category is on', async () => {
    ctx.m.tools.setToolEnabled('calculator', false);
    const r = await ctx.m.executor.execute(
      { id: 'd1', name: 'calculator', arguments: { expression: '1+1' } },
      directToolContext(ctx.m, p, 'cli'),
      { untrustedSeen: false, userRequest: 'test' },
    );
    ctx.m.tools.setToolEnabled('calculator', true);
    expect(r.ok).toBe(false);
    expect(r.result.content).toMatch(/disabled/i);
  });
});
