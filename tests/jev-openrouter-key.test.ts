/**
 * v5.20.0 — Jev uses the OpenRouter key that chat already uses. Before, Jev only looked at the env
 * var OPENROUTER_API_KEY, so an installation whose key was stored through the LLM panel reported
 * "Jev is not in the decision chain" while it was talking to OpenRouter with a chat model.
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { ConfigSchema, resolveJevKey } from '@mercury/core';
import { makeMercury } from './helpers.js';

const FAKE = 'sk-or-v1-chat-key-for-tests-only';
let saved: string | undefined;
beforeEach(() => {
  saved = process.env.OPENROUTER_API_KEY;
  delete process.env.OPENROUTER_API_KEY;
});
afterEach(() => {
  if (saved === undefined) delete process.env.OPENROUTER_API_KEY;
  else process.env.OPENROUTER_API_KEY = saved;
});

const withProviders = (providers: Record<string, unknown>, decision: Record<string, unknown> = {}) =>
  ConfigSchema.parse({ llm: { providers }, decision });

describe('resolveJevKey', () => {
  it('uses the key of the OpenRouter chat provider when the env var is not set', () => {
    const cfg = withProviders({ openrouter: { type: 'openrouter', apiKey: FAKE } });
    expect(resolveJevKey(cfg, {})).toEqual({ key: FAKE, source: 'provider', from: 'openrouter' });
  });

  it('prefers the env var decision.jev.apiKeyEnv', () => {
    const cfg = withProviders({ openrouter: { type: 'openrouter', apiKey: FAKE } });
    expect(resolveJevKey(cfg, { OPENROUTER_API_KEY: 'from-env' })).toEqual({ key: 'from-env', source: 'env', from: 'OPENROUTER_API_KEY' });
  });

  it('finds an openai-compatible provider that points at openrouter.ai, and its own env var', () => {
    const cfg = withProviders({ mine: { type: 'openai-compatible', baseUrl: 'https://openrouter.ai/api/v1', apiKeyEnv: 'MY_OR_KEY' } });
    expect(resolveJevKey(cfg, { MY_OR_KEY: 'abc' })).toEqual({ key: 'abc', source: 'provider', from: 'mine' });
    expect(resolveJevKey(cfg, {})).toBeUndefined();
  });

  it('never uses a disabled provider, another service or a look-alike host', () => {
    expect(resolveJevKey(withProviders({ openrouter: { type: 'openrouter', apiKey: FAKE, enabled: false } }), {})).toBeUndefined();
    expect(resolveJevKey(withProviders({ openai: { type: 'openai', apiKey: FAKE } }), {})).toBeUndefined();
    expect(resolveJevKey(withProviders({ x: { type: 'openai-compatible', baseUrl: 'https://openrouter.ai.evil.example/v1', apiKey: FAKE } }), {})).toBeUndefined();
  });

  it('never sends a chat key to a Jev endpoint on another host', () => {
    const cfg = withProviders({ openrouter: { type: 'openrouter', apiKey: FAKE } }, { jev: { baseUrl: 'https://jev.internal.example/v1' } });
    expect(resolveJevKey(cfg, {})).toBeUndefined();
  });
});

describe('decision status', () => {
  it('Jev is in the chain with only the LLM-panel key, and the status never contains the key', async () => {
    const ctx = await makeMercury({ llm: { providers: { openrouter: { type: 'openrouter', apiKey: FAKE } } } });
    try {
      const s = ctx.m.decisionsStatus();
      expect(s.jevInChain).toBe(true);
      expect(s.warning).toBeNull();
      expect(s.jev).toMatchObject({ keyPresent: true, keySource: 'provider', keyFrom: 'openrouter' });
      expect(JSON.stringify(s)).not.toContain(FAKE);
    } finally {
      await ctx.close();
    }
  });

  it('a key added while Mercury runs counts at once; without one the warning names both places', async () => {
    const ctx = await makeMercury();
    try {
      const before = ctx.m.decisionsStatus();
      expect(before.jevInChain).toBe(false);
      expect(before.jev).toMatchObject({ keyPresent: false, keySource: null, keyFrom: null });
      expect(before.warning).toMatch(/OPENROUTER_API_KEY/);
      expect(before.warning).toMatch(/LLM panel/);
      ctx.m.config.llm.providers.openrouter = ConfigSchema.parse({ llm: { providers: { openrouter: { type: 'openrouter', apiKey: FAKE } } } }).llm.providers.openrouter!;
      expect(ctx.m.decisionsStatus().jevInChain).toBe(true);
      expect(ctx.m.decisions.chain()[0]).toBe('jev');
    } finally {
      await ctx.close();
    }
  });
});
