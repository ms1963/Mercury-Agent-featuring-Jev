/**
 * Guards `mercury.example.yaml` — the committed template users copy to
 * `~/.mercury/config.yaml`. It must (a) stay valid against the live ConfigSchema
 * so the active (uncommented) settings never drift, and (b) keep DOCUMENTING the
 * knobs users most often look for: an LLM provider/model, the automatic LLM
 * fallback provider/model chain (`llm.fallback`), and the Jev decision model
 * (`decision.jev`). These were missing before and are easy to drop again.
 */
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import YAML from 'yaml';
import { ConfigSchema } from '@mercury/core';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const EXAMPLE = join(ROOT, 'mercury.example.yaml');
const text = readFileSync(EXAMPLE, 'utf8');

describe('mercury.example.yaml', () => {
  it('its active (uncommented) settings are valid against ConfigSchema', () => {
    // A template section whose examples are all commented out parses as null
    // (e.g. `providers:` with only comments beneath). That means "no active
    // value" — equivalent to absent, letting the schema default apply — so drop
    // nulls recursively before validating the active structure.
    const stripNull = (v: unknown): unknown => {
      if (Array.isArray(v)) return v.map(stripNull);
      if (v && typeof v === 'object') {
        const out: Record<string, unknown> = {};
        for (const [k, val] of Object.entries(v as Record<string, unknown>)) {
          if (val === null) continue;
          out[k] = stripNull(val);
        }
        return out;
      }
      return v;
    };
    const active = stripNull(YAML.parse(text)) as Record<string, unknown>;
    expect(() => ConfigSchema.parse(active)).not.toThrow();
  });

  it('documents configuring an LLM provider and the default model', () => {
    expect(text).toMatch(/^\s*defaultModel:/m);
    expect(text).toMatch(/^\s*providers:/m);
  });

  it('documents the fallback LLM provider/model chain (llm.fallback)', () => {
    // The ordered provider/model chain — distinct from router.fallback.
    expect(text).toMatch(/Fallback LLM provider\/model chain/i);
    expect(text).toMatch(/#\s*fallback:/);
    expect(text).toMatch(/#\s*- provider:\s*\w+/);
    expect(text).toMatch(/#\s*model:\s*\S+/);
  });

  it('documents the Jev decision provider and model', () => {
    expect(text).toMatch(/^\s*provider:\s*auto\b/m); // decision.provider
    expect(text).toMatch(/#\s*jev:/);
    expect(text).toMatch(/#\s*model:\s*typesafe\/jev/);
  });

  it('distinguishes router.fallback from llm.fallback', () => {
    expect(text).toMatch(/DIFFERENT from `llm\.fallback`/);
  });

  it('the documented example shapes are themselves valid against ConfigSchema', () => {
    // Mirrors the commented llm.fallback / llm.routing / decision.jev examples in
    // the template, so if a user uncomments them they are guaranteed to parse.
    const cfg = {
      llm: {
        defaultModel: 'auto',
        providers: { ollama: { type: 'ollama', baseUrl: 'http://localhost:11434/v1', enabled: true } },
        fallback: [
          { provider: 'openai', model: 'gpt-4o-mini' },
          { provider: 'anthropic', model: 'claude-3-5-sonnet' },
          { provider: 'ollama', model: 'llama3.1', baseUrl: 'http://localhost:11434/v1' },
        ],
        routing: [
          { provider: 'openai', model: 'gpt-4o', criteria: ['reasoning', 'code'] },
          { provider: 'ollama', model: 'llama3.1', criteria: ['default'] },
        ],
      },
      decision: {
        provider: 'auto',
        jev: { model: 'typesafe/jev-1.13', baseUrl: 'https://openrouter.ai/api/alpha', apiKeyEnv: 'OPENROUTER_API_KEY', timeoutMs: 20000 },
        llmModel: 'auto',
      },
    };
    expect(() => ConfigSchema.parse(cfg)).not.toThrow();
  });
});
