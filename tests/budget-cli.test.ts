/**
 * `mercury budget` CLI: per-user / per-model token & cost budget management.
 *
 * Exercises list/add/remove/usage against a real (isolated) Mercury instance, covering the
 * happy paths, the validation guards (missing cap, bad period/number) and the read-only
 * config-rule / missing-id / --force guards. The command is a thin wrapper over
 * BudgetService (rules/setBudget/deleteBudget/usage/report), so these assertions also pin
 * the behaviour operators rely on when capping spend.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { budgetCmd, BUDGET_HELP, parseArgs } from '@mercury/cli';
import type { Mercury } from '@mercury/runtime';
import { makeMercury } from './helpers.js';

/** Run `mercury budget <args...>` against `m`, returning everything it printed to stdout. */
async function run(m: Mercury, ...args: string[]): Promise<string> {
  const lines: string[] = [];
  const spy = vi.spyOn(console, 'log').mockImplementation((...a: unknown[]) => void lines.push(a.join(' ')));
  try {
    await budgetCmd(m, parseArgs(['budget', ...args]));
  } finally {
    spy.mockRestore();
  }
  return lines.join('\n');
}

describe('mercury budget', () => {
  let ctx: Awaited<ReturnType<typeof makeMercury>>;
  const m = (): Mercury => ctx.m;

  beforeEach(async () => {
    ctx = await makeMercury();
  });
  afterEach(async () => {
    await ctx.close();
  });

  it('prints help with no subcommand and on --help', async () => {
    expect(await run(m())).toBe(BUDGET_HELP);
    expect(await run(m(), '--help')).toContain('mercury budget');
  });

  it('lists nothing on a fresh instance', async () => {
    expect(await run(m(), 'list')).toContain('no budget rules');
  });

  it('adds a token rule and shows it in list and list --json', async () => {
    const added = await run(m(), 'add', '--user', '*', '--model', '*', '--period', 'daily', '--max-tokens', '2000000');
    expect(added).toMatch(/added budget bud_/);
    expect(added).toContain('maxTokens=2000000');

    const list = await run(m(), 'list');
    expect(list).toContain('daily');
    expect(list).toContain('tokens 0/2.0M');
    expect(list).toContain('[stored]');

    const json = JSON.parse(await run(m(), 'list', '--json')) as Array<Record<string, unknown>>;
    expect(json).toHaveLength(1);
    expect(json[0]).toMatchObject({ user: '*', model: '*', period: 'daily', maxTokens: 2000000, readOnly: false });
    expect((json[0] as { id: string }).id.startsWith('bud_')).toBe(true);
  });

  it('adds a monthly cost rule for a specific user/model glob', async () => {
    const out = await run(m(), 'add', '--user', 'alice', '--model', 'openai/*', '--period', 'monthly', '--max-cost', '50');
    expect(out).toContain('user=alice');
    expect(out).toContain('model=openai/*');
    expect(out).toContain('monthly');
    expect(out).toContain('maxCost=$50');
    expect(await run(m(), 'list')).toContain('cost $0.00/$50.00');
  });

  it('records a rule via setBudget that BudgetService.rules() returns (stored id)', async () => {
    await run(m(), 'add', '--user', 'bob', '--period', 'daily', '--max-tokens', '100');
    const rules = m().budgets.rules();
    expect(rules.some((r) => r.user === 'bob' && r.maxTokens === 100 && r.id.startsWith('bud_'))).toBe(true);
  });

  it('rejects an add with neither --max-tokens nor --max-cost', async () => {
    await expect(run(m(), 'add', '--user', 'x')).rejects.toThrow(/at least one of/);
  });

  it('rejects a non-positive or non-numeric cap and a bad period', async () => {
    await expect(run(m(), 'add', '--max-tokens', '0')).rejects.toThrow(/positive number/);
    await expect(run(m(), 'add', '--max-cost', 'abc')).rejects.toThrow(/positive number/);
    await expect(run(m(), 'add', '--period', 'weekly', '--max-tokens', '5')).rejects.toThrow(/daily.*monthly/);
  });

  it('removes a stored rule only with --force', async () => {
    await run(m(), 'add', '--user', 'carol', '--max-tokens', '5');
    const id = (m().budgets.rules().find((r) => r.user === 'carol'))!.id;

    const refused = await run(m(), 'remove', id);
    expect(refused).toContain('without --force');
    expect(m().budgets.rules().some((r) => r.id === id)).toBe(true);

    const removed = await run(m(), 'remove', id, '--force');
    expect(removed).toContain(`removed budget ${id}`);
    expect(m().budgets.rules().some((r) => r.id === id)).toBe(false);
  });

  it('refuses to remove a read-only config rule and an unknown id', async () => {
    await expect(run(m(), 'remove', 'config_0', '--force')).rejects.toThrow(/read-only/);
    await expect(run(m(), 'remove', 'bud_nope', '--force')).rejects.toThrow(/no stored budget rule/);
  });

  it('surfaces config budgets.rules as read-only alongside stored rules', async () => {
    const withConfig = await makeMercury({ budgets: { rules: [{ user: '*', model: '*', period: 'daily', maxTokens: 10 }] } });
    try {
      const json = JSON.parse(await run(withConfig.m, 'list', '--json')) as Array<Record<string, unknown>>;
      expect(json).toHaveLength(1);
      expect(json[0]).toMatchObject({ readOnly: true, maxTokens: 10 });
      expect((json[0] as { id: string }).id).toBe('config_0');
    } finally {
      await withConfig.close();
    }
  });

  it('reports usage (empty ledger) in text and json', async () => {
    expect(await run(m(), 'usage')).toContain('no recorded usage');
    expect(JSON.parse(await run(m(), 'usage', '--json'))).toEqual([]);
    await expect(run(m(), 'usage', '--days', '0')).rejects.toThrow(/positive number/);
  });

  it('reflects recorded ledger usage in usage and list', async () => {
    await run(m(), 'add', '--user', 'dan', '--model', 'openai/gpt-4o-mini', '--period', 'daily', '--max-tokens', '1000');
    m().budgets.record('dan', 'openai/gpt-4o-mini', { inputTokens: 100, outputTokens: 50 }, 0.25);

    const usage = await run(m(), 'usage', '--user', 'dan');
    expect(usage).toContain('openai/gpt-4o-mini');
    expect(usage).toContain('TOTAL');
    const rows = JSON.parse(await run(m(), 'usage', '--user', 'dan', '--json')) as Array<Record<string, unknown>>;
    expect(rows[0]).toMatchObject({ model: 'openai/gpt-4o-mini', tokens: 150, calls: 1 });

    const list = await run(m(), 'list', '--json') as string;
    const rule = (JSON.parse(list) as Array<{ user: string; used: { tokens: number } }>).find((r) => r.user === 'dan')!;
    expect(rule.used.tokens).toBe(150);
  });
});
