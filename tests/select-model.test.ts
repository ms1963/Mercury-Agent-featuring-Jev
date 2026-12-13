/**
 * Routing-ready model-selection seam (v5.3.0, Feature 7) + config.yaml default/fallbacks
 * normalization (v5.3.0, Feature 6).
 *
 * These are pure-unit guards:
 *   - splitModelId parses "<provider>/<model>" (model may itself contain slashes).
 *   - defaultSelectModel honours an explicit pin, else the configured default (llm.default →
 *     llm.defaultModel), and always returns the effective fallback chain minus the primary.
 *   - selectModel delegates to a supplied selector and falls back to the default when the
 *     selector returns undefined.
 *   - normalizeLlmConfig folds the readable `default:` + `fallbacks:` form into the canonical
 *     `defaultModel` / `fallback` fields without clobbering an explicit historical config.
 */
import { describe, expect, it } from 'vitest';
import type { MercuryConfig } from '@mercury/core';
import {
  ConfigSchema,
  defaultSelectModel,
  normalizeLlmConfig,
  selectModel,
  splitModelId,
} from '@mercury/core';

/** Build a full MercuryConfig with the given llm overrides (schema fills every default). */
function cfg(llm: Record<string, unknown>): MercuryConfig {
  return ConfigSchema.parse({ llm });
}

describe('splitModelId', () => {
  it('splits a canonical provider/model id', () => {
    expect(splitModelId('openai/gpt-4o')).toEqual({ provider: 'openai', model: 'gpt-4o', id: 'openai/gpt-4o' });
  });
  it('keeps everything after the FIRST slash as the model', () => {
    expect(splitModelId('openrouter/qwen/qwen-2.5')).toEqual({
      provider: 'openrouter',
      model: 'qwen/qwen-2.5',
      id: 'openrouter/qwen/qwen-2.5',
    });
  });
  it('treats a slashless id as a bare model', () => {
    expect(splitModelId('local-model')).toEqual({ provider: '', model: 'local-model', id: 'local-model' });
  });
});

describe('defaultSelectModel', () => {
  const base = cfg({
    defaultModel: 'openai/gpt-4o',
    fallback: [
      { provider: 'openai', model: 'gpt-4o' },
      { provider: 'anthropic', model: 'claude-3-5-sonnet' },
      { provider: 'local', model: 'llama3' },
    ],
  });

  it('uses the configured defaultModel as the primary and excludes it from fallbacks', () => {
    const sel = defaultSelectModel('hi', {}, base);
    expect(sel.id).toBe('openai/gpt-4o');
    expect(sel.provider).toBe('openai');
    expect(sel.fallbacks).toEqual(['anthropic/claude-3-5-sonnet', 'local/llama3']);
    expect(sel.fallbacks).not.toContain('openai/gpt-4o');
  });

  it('honours an explicitly pinned model over the default', () => {
    const sel = defaultSelectModel('hi', { explicitModel: 'anthropic/claude-3-5-sonnet' }, base);
    expect(sel.id).toBe('anthropic/claude-3-5-sonnet');
    // the pinned primary is removed from its own fallback list
    expect(sel.fallbacks).toEqual(['openai/gpt-4o', 'local/llama3']);
  });

  it('ignores the "auto" sentinel as an explicit pin', () => {
    const sel = defaultSelectModel('hi', { explicitModel: 'auto' }, base);
    expect(sel.id).toBe('openai/gpt-4o');
  });

  it('prefers the readable llm.default object when defaultModel is still "auto"', () => {
    const c = cfg({ default: { provider: 'anthropic', model: 'claude-3-5-sonnet' } });
    const norm = normalizeLlmConfig(c);
    const sel = defaultSelectModel('hi', {}, norm);
    expect(sel.id).toBe('anthropic/claude-3-5-sonnet');
  });
});

describe('selectModel (pluggable seam)', () => {
  const base = cfg({ defaultModel: 'openai/gpt-4o', fallback: [{ provider: 'openai', model: 'gpt-4o' }] });

  it('delegates to a provided selector when it returns a selection', () => {
    const sel = selectModel('route me', {}, base, () => ({
      provider: 'custom',
      model: 'router-pick',
      id: 'custom/router-pick',
      fallbacks: ['openai/gpt-4o'],
    }));
    expect(sel.id).toBe('custom/router-pick');
  });

  it('falls back to the default selection when the selector returns undefined', () => {
    const sel = selectModel('route me', {}, base, () => undefined);
    expect(sel.id).toBe('openai/gpt-4o');
  });

  it('uses the default selection when no selector is supplied', () => {
    expect(selectModel('hi', {}, base).id).toBe('openai/gpt-4o');
  });
});

describe('normalizeLlmConfig (config.yaml default + fallbacks)', () => {
  it('folds llm.default into defaultModel when defaultModel is the "auto" sentinel', () => {
    const c = cfg({ default: { provider: 'openai', model: 'gpt-4o' } });
    expect(c.llm.defaultModel).toBe('auto'); // schema default before normalization
    const n = normalizeLlmConfig(c);
    expect(n.llm.defaultModel).toBe('openai/gpt-4o');
  });

  it('does NOT clobber an explicit historical defaultModel', () => {
    const c = cfg({ defaultModel: 'anthropic/claude-3-5-sonnet', default: { provider: 'openai', model: 'gpt-4o' } });
    const n = normalizeLlmConfig(c);
    expect(n.llm.defaultModel).toBe('anthropic/claude-3-5-sonnet');
  });

  it('folds llm.fallbacks into the canonical fallback chain when fallback is empty', () => {
    const c = cfg({
      fallbacks: [
        { provider: 'openai', model: 'gpt-4o' },
        { provider: 'local', model: 'llama3' },
      ],
    });
    const n = normalizeLlmConfig(c);
    expect(n.llm.fallback.map((e) => `${e.provider}/${e.model}`)).toEqual(['openai/gpt-4o', 'local/llama3']);
  });

  it('does NOT clobber an explicit historical fallback chain', () => {
    const c = cfg({
      fallback: [{ provider: 'anthropic', model: 'claude-3-5-sonnet' }],
      fallbacks: [{ provider: 'openai', model: 'gpt-4o' }],
    });
    const n = normalizeLlmConfig(c);
    expect(n.llm.fallback.map((e) => `${e.provider}/${e.model}`)).toEqual(['anthropic/claude-3-5-sonnet']);
  });
});
