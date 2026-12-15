/**
 * generate_image (v5.8.0) — native OpenAI gpt-image-1 tool.
 *
 * Covers the pure, network-free building blocks: the request-body shape sent to OpenAI, the
 * `${SECRET:openai_api_key}` key resolution (secret backend first, OPENAI_API_KEY env fallback,
 * graceful missing-key handling), and the tool's presence/registration (toolset `media`, risk
 * `safe`, and the traffic-light GREEN default it therefore inherits).
 */
import { describe, expect, it } from 'vitest';
import {
  BUILTIN_TOOLS,
  gptImageRequestBody,
  resolveOpenAiImageKey,
  GPT_IMAGE_SIZES,
  OPENAI_IMAGE_KEY_REF,
  type AnyTool,
} from '@mercury/tools';
import { ConfigSchema, defaultToolState } from '@mercury/core';

describe('gpt-image-1 request body', () => {
  it('builds the model/prompt/size/n payload', () => {
    expect(gptImageRequestBody('a red cube', '1024x1024')).toEqual({ model: 'gpt-image-1', prompt: 'a red cube', size: '1024x1024', n: 1 });
  });
  it('honours an explicit model and size', () => {
    expect(gptImageRequestBody('x', '1536x1024', 'gpt-image-1')).toMatchObject({ size: '1536x1024', model: 'gpt-image-1' });
  });
  it('exposes the documented size set', () => {
    expect(GPT_IMAGE_SIZES).toContain('1024x1024');
    expect(GPT_IMAGE_SIZES).toContain('auto');
  });
});

describe('OpenAI key resolution via ${SECRET:...}', () => {
  const cfg = ConfigSchema.parse({});

  it('resolves the secret through the env backend (secret name openai_api_key)', () => {
    expect(resolveOpenAiImageKey(cfg, { openai_api_key: 'sk-secret-123' })).toBe('sk-secret-123');
  });
  it('falls back to the OPENAI_API_KEY env var', () => {
    expect(resolveOpenAiImageKey(cfg, { OPENAI_API_KEY: 'sk-env-456' })).toBe('sk-env-456');
  });
  it('returns undefined when no key is available (graceful missing-key handling)', () => {
    expect(resolveOpenAiImageKey(cfg, {})).toBeUndefined();
  });
  it('uses the openai_api_key reference by default', () => {
    expect(OPENAI_IMAGE_KEY_REF).toBe('${SECRET:openai_api_key}');
  });
});

describe('generate_image registration', () => {
  const tool = BUILTIN_TOOLS.find((t) => t.name === 'generate_image') as AnyTool;

  it('is registered as a built-in media tool', () => {
    expect(tool).toBeDefined();
    expect(tool.toolset).toBe('media');
    expect(tool.risk).toBe('safe');
  });
  it('defaults to the GREEN traffic-light state (not exec/delete_file)', () => {
    expect(defaultToolState(tool)).toBe('green');
  });
  it('requires a prompt parameter', () => {
    const schema = tool.parameters as { required?: string[]; properties?: Record<string, unknown> };
    expect(schema.required).toContain('prompt');
    expect(schema.properties).toHaveProperty('size');
  });
});
