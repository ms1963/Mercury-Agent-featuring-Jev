/**
 * Guards `examples/config.openrouter-qwen.yaml` — the ready-to-use example a user
 * copies to `~/.mercury/config.yaml` for an OpenRouter(default) + Ollama(fallback)
 * + Jev-on-OpenRouter setup. Unlike `mercury.example.yaml` (a template whose model
 * lines are commented), this file is fully ACTIVE, so it must parse valid against
 * the live ConfigSchema AND actually define a concrete default LLM (not `auto`) —
 * the whole point of the file and the thing the user reported missing.
 */
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import YAML from 'yaml';
import { ConfigSchema } from '@mercury/core';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const EXAMPLE = join(ROOT, 'examples', 'config.openrouter-qwen.yaml');
const text = readFileSync(EXAMPLE, 'utf8');
const cfg = ConfigSchema.parse(YAML.parse(text));

describe('examples/config.openrouter-qwen.yaml', () => {
  it('parses valid against the live ConfigSchema', () => {
    expect(() => ConfigSchema.parse(YAML.parse(text))).not.toThrow();
  });

  it('defines a CONCRETE default LLM (not auto) via OpenRouter', () => {
    expect(cfg.llm.defaultModel).not.toBe('auto');
    expect(cfg.llm.defaultModel).toMatch(/^openrouter\//);
  });

  it('enables the OpenRouter provider keyed from an env var (no inline key)', () => {
    const or = cfg.llm.providers.openrouter;
    expect(or?.type).toBe('openrouter');
    expect(or?.enabled).toBe(true);
    expect(or?.apiKeyEnv).toBe('OPENROUTER_API_KEY');
    expect(or?.apiKey).toBeUndefined();
  });

  it('has an Ollama fallback entry in the llm.fallback chain', () => {
    expect(cfg.llm.fallback.some((f) => f.provider === 'ollama' && !!f.model)).toBe(true);
  });

  it('uses Jev over OpenRouter (env-keyed) with the LLM as fallback', () => {
    expect(cfg.decision.provider).toBe('auto');
    expect(cfg.decision.jev.baseUrl).toMatch(/openrouter\.ai/);
    expect(cfg.decision.jev.apiKeyEnv).toBe('OPENROUTER_API_KEY');
  });

  it('never embeds a raw API key value (keys live in ~/.mercury/.env)', () => {
    // Only env-var NAMES may appear; a literal `apiKey:` with a value must not.
    expect(text).not.toMatch(/^\s*apiKey:\s*\S/m);
  });
});
