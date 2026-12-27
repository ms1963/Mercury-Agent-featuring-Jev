/**
 * Authoring step for self-extending tools.
 *
 * Builds the prompt sent to the (injected) LLM runner to draft a tool, and parses + structurally
 * validates the model's JSON response into a {@link SynthesizedToolDraft}. Pure: the LLM runner is
 * injected, so authoring is unit-testable with a stub that returns canned JSON.
 */
import { z } from 'zod';
import { emptyManifest, type CapabilityManifest, type SynthBlocked, type SynthesizedToolDraft, type SynthRuntime } from './types.js';

/** What the agent is asking for — the gap that motivated synthesis. */
export interface AuthoringRequest {
  /** The missing capability (human description or the requested tool name). */
  capability: string;
  /** The triggering task/prompt context. */
  context: string;
  /** Runtimes the policy allows (the model must pick one of these). */
  allowedRuntimes: SynthRuntime[];
  /** Capabilities the policy is willing to grant (so the model doesn't over-ask). */
  grantable: { filesystem: boolean; network: boolean; hosts: string[]; shell: boolean };
  /** Precise requirements: inputs, behaviour, edge cases. */
  spec?: string;
  /** Real requests or calls the tool has to handle. */
  examples?: string[];
  /** Tools that exist already, so the new one neither repeats them nor takes one of their names. */
  existingTools?: { name: string; description: string }[];
  /** Programs and libraries that are installed where the tool will run. */
  environment?: string;
  /** Wall-clock limit of one call in milliseconds. */
  timeoutMs?: number;
}

/** What went wrong with the previous draft, for a repair round. */
export interface RepairRequest {
  previous: string;
  problem: string;
}

/**
 * Build the authoring prompt. It instructs the model to return ONLY a JSON object with the tool's
 * name, description, parameters (JSON schema), runtime, code, test and a least-privilege capability
 * manifest. The polyglot protocol (read JSON args on stdin, write a JSON/text result to stdout) is
 * spelled out so the generated code is runnable behind the existing out-of-process boundary.
 */
export function buildAuthoringPrompt(req: AuthoringRequest): string {
  const grant = req.grantable;
  const line = (t: string, n: number): string => t.replace(/\s+/g, ' ').trim().slice(0, n);
  const others = (req.existingTools ?? []).slice(0, 220);
  return [
    'You are generating a NEW tool for an AI agent because a needed capability is missing.',
    `Missing capability: ${req.capability}`,
    ...(req.spec ? ['Requirements:', req.spec.slice(0, 4000)] : []),
    ...(req.examples?.length ? ['It must handle these real cases:', ...req.examples.slice(0, 6).map((e) => `  - ${line(e, 400)}`)] : []),
    `Triggering context: ${req.context.slice(0, 1000)}`,
    '',
    'Return ONLY a single JSON object (no markdown, no prose) with these fields:',
    '  name        : snake_case slug, [a-z][a-z0-9_]{2,63}',
    '  description : one or two sentences saying exactly what the tool does, when to use it and what',
    '                it returns. The agent chooses the tool by this text alone.',
    '  parameters  : a JSON Schema object ({ "type":"object", "properties":{...}, "required":[...] }).',
    '                Give every property a "description" with its format, unit and default.',
    `  runtime     : one of ${JSON.stringify(req.allowedRuntimes)}`,
    '  code        : the implementation, as one string or as an array of lines. It MUST define a',
    '                function run(args) that takes the parsed arguments object and returns the result',
    '                (a dict/object, or a string), AND include a main guard that reads a JSON object',
    '                of arguments from STDIN and writes the result to STDOUT as JSON',
    '                {"content": "...", "isError": false}. "content" is a string: print a dict/object',
    '                as JSON text, not as its language representation. Print nothing else to STDOUT.',
    '                On bad input or failure write {"content": "<what is wrong and how to fix the',
    '                call>", "isError": true} instead of a stack trace.',
    '                  - python: `def run(args): ...` plus `if __name__ == "__main__":` reading',
    '                    sys.stdin and printing with json.dumps.',
    '                  - node  : `export function run(args) { ... }` plus a main guard (detect',
    '                    import.meta.url === main) reading process.stdin and writing the JSON result.',
    '  test        : a SELF-CONTAINED unit test that IMPORTS run from the implementation and asserts',
    '                its behaviour, exiting NON-ZERO on failure. python: `from main import run` (the',
    '                impl is saved as main.py). node: `import { run } from "./main.mjs"` (saved as',
    '                main.mjs). Use plain asserts, no test framework. Test the normal case, an edge case',
    '                and bad input. The test must not need the network: test the parsing with a literal',
    '                sample instead. It may create temporary files.',
    '  example     : the arguments of ONE harmless real call. The finished program is started with it',
    '                and must answer without an error.',
    '  exampleFiles: optional object {"relative/path": "text"} with small files the example needs.',
    '  capabilities: a least-privilege manifest { filesystem:boolean, network:"none"|"allow",',
    '                hosts:string[], shell:boolean }. Request the MINIMUM you need; anything you do',
    '                not declare is denied at runtime.',
    '',
    'How the tool runs:',
    '  - It is a stand-alone program, started anew for every call. It cannot call the agent, its other',
    '    tools or a language model, and it keeps no state between calls.',
    '  - The working folder of the user is in the environment variable MERCURY_WORKDIR. Resolve relative',
    '    paths against it and refuse a path that leaves it. The current directory is the folder of the',
    '    tool itself: never write there; use a temporary directory for intermediate files.',
    `  - One call is stopped after ${Math.round((req.timeoutMs ?? 15_000) / 1000)} seconds. Give every network request and every child process a shorter limit.`,
    '  - Keep the output short enough to read: the agent sees it as text.',
    ...(req.environment ? [`  - Installed here: ${req.environment}. Nothing else can be installed; check that a program exists and say clearly when it does not.`] : []),
    '',
    'Hard limits on what will be granted (do NOT request more or the tool is rejected):',
    `  filesystem allowed: ${grant.filesystem}`,
    `  network allowed   : ${grant.network}${grant.network ? ` (only these hosts: ${grant.hosts.includes('*') ? 'any host' : grant.hosts.join(', ') || '(none configured)'})` : ''}`,
    `  shell allowed     : ${grant.shell}`,
    '  shell means starting other programs; filesystem means reading or writing files of the user.',
    'If the capability cannot be provided within these limits, or needs an account, a key or a paid',
    'service, do not fake it. Return instead:',
    '  {"impossible": "<why, in one sentence>", "needs": {"hosts": ["api.example.com"], "network": true, "shell": false, "filesystem": false, "other": "<key or account, if any>"}}',
    '',
    ...(others.length ? ['Tools that exist already (do not repeat one of them and do not use one of these names):', ...others.map((t) => `  ${t.name}: ${line(t.description, 90)}`), ''] : []),
    'Prefer a pure, dependency-free implementation. Never read secrets or environment variables for',
    'credentials — the sandbox passes none. Output the JSON object now.',
  ].join('\n');
}

/** The prompt of a repair round: the full task again, the previous answer, and what failed. */
export function buildRepairPrompt(req: AuthoringRequest, repair: RepairRequest): string {
  return [
    buildAuthoringPrompt(req),
    '',
    'Your previous answer did not pass the checks.',
    'Previous answer:',
    repair.previous.slice(0, 24_000),
    '',
    'What failed:',
    repair.problem.slice(0, 5000),
    '',
    'Find the cause first: it may be in the implementation or in the test. Then return the complete',
    'corrected JSON object with all fields. Do not weaken the test to make it pass.',
  ].join('\n');
}

/** Read an author's "this cannot be built" answer; undefined when the answer is a normal draft. */
export function parseImpossible(raw: string): SynthBlocked | undefined {
  const json = extractJsonObject(raw);
  if (!json) return undefined;
  let o: unknown;
  try {
    o = JSON.parse(json);
  } catch {
    return undefined;
  }
  const v = o as { impossible?: unknown; needs?: Record<string, unknown>; code?: unknown };
  if (!v || typeof v !== 'object' || typeof v.impossible !== 'string' || !v.impossible.trim() || v.code) return undefined;
  const n = v.needs && typeof v.needs === 'object' ? v.needs : {};
  const hosts = Array.isArray(n.hosts) ? n.hosts.filter((h): h is string => typeof h === 'string' && HOST_RE.test(h.trim())).map((h) => h.trim().toLowerCase()).slice(0, 10) : [];
  return {
    reason: v.impossible.trim().slice(0, 400),
    needs: {
      ...(n.filesystem === true ? { filesystem: true } : {}),
      ...(n.network === true || hosts.length ? { network: true } : {}),
      ...(n.shell === true ? { shell: true } : {}),
      ...(hosts.length ? { hosts } : {}),
      ...(typeof n.other === 'string' && n.other.trim() ? { other: n.other.trim().slice(0, 200) } : {}),
    },
  };
}

/** A host name, optionally with a leading `*.`; no scheme, path or port. */
export const HOST_RE = /^(?:\*\.)?[a-z0-9](?:[a-z0-9-]*[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]*[a-z0-9])?)+$/i;

const RuntimeSchema = z.enum(['python', 'node']);

const ManifestSchema = z.object({
  filesystem: z.boolean().default(false),
  // Models often write true or false here, like in the fields next to it.
  network: z.preprocess((v) => (typeof v === 'boolean' ? (v ? 'allow' : 'none') : v), z.enum(['none', 'allow']).default('none')),
  hosts: z.array(z.string()).default([]),
  shell: z.boolean().default(false),
});

/** Source text; some models return code as an array of lines, which avoids escaping mistakes. */
const Source = z.unknown().transform((v, ctx): string => {
  const text = sourceText(v);
  if (text !== undefined) return text;
  // The answer goes back to the model as it is, so it has to say what was wrong.
  const got = v === undefined || v === null ? 'it is missing' : Array.isArray(v) ? 'the array contains something other than lines of text' : `it is ${typeof v === 'object' ? `an object with the keys ${Object.keys(v).slice(0, 6).join(', ')}` : `a ${typeof v}`}`;
  ctx.addIssue({ code: 'custom', message: `must be the source text as one string or as an array of lines, but ${got}` });
  return z.NEVER;
});

/** Source text in the forms models use: a string, lines, or an object around one of them. */
function sourceText(v: unknown, depth = 0): string | undefined {
  if (typeof v === 'string') return v;
  if (Array.isArray(v)) return v.length && v.every((l) => typeof l === 'string') ? v.join('\n') : undefined;
  if (v && typeof v === 'object' && depth === 0) {
    const o = v as Record<string, unknown>;
    for (const k of ['code', 'source', 'lines', 'content', 'text']) {
      const t = sourceText(o[k], 1);
      if (t !== undefined) return t;
    }
    // {"test_main.py": "..."}: one file under its name
    const keys = Object.keys(o);
    if (keys.length === 1 && /\.(?:py|mjs|js)$/.test(keys[0]!)) return sourceText(o[keys[0]!], 1);
  }
  return undefined;
}

const DraftSchema = z.object({
  name: z.string(),
  description: z.string(),
  parameters: z.record(z.string(), z.unknown()).default({ type: 'object', properties: {} }),
  runtime: RuntimeSchema,
  code: Source,
  test: Source,
  capabilities: ManifestSchema.default(emptyManifest()),
  example: z.record(z.string(), z.unknown()).nullish(),
  exampleFiles: z.record(z.string(), Source).nullish(),
});

/** Parse result: either a validated draft or a list of structural errors. */
export type ParseResult = { ok: true; draft: SynthesizedToolDraft } | { ok: false; errors: string[] };

/**
 * Extract a JSON object from the model's raw output (tolerating ```json fences / leading prose) and
 * validate it into a {@link SynthesizedToolDraft}. Returns structural errors rather than throwing.
 */
export function parseDraft(raw: string): ParseResult {
  const json = extractJsonObject(raw);
  if (json === undefined) return { ok: false, errors: ['no JSON object found in author output'] };
  let parsed: unknown;
  try {
    parsed = JSON.parse(json);
  } catch (err) {
    return { ok: false, errors: [`author output is not valid JSON: ${err instanceof Error ? err.message : String(err)}`] };
  }
  const result = DraftSchema.safeParse(parsed);
  if (!result.success) {
    return { ok: false, errors: result.error.issues.map((i) => `${i.path.join('.') || '(root)'}: ${i.message}`) };
  }
  const d = result.data;
  const manifest: CapabilityManifest = {
    filesystem: d.capabilities.filesystem,
    network: d.capabilities.network,
    hosts: d.capabilities.hosts,
    shell: d.capabilities.shell,
  };
  return {
    ok: true,
    draft: {
      name: d.name.trim(),
      description: d.description.trim(),
      parameters: d.parameters,
      runtime: d.runtime,
      code: d.code,
      test: d.test,
      capabilities: manifest,
      ...(d.example ? { example: d.example } : {}),
      ...(d.exampleFiles && Object.keys(d.exampleFiles).length ? { exampleFiles: d.exampleFiles } : {}),
    },
  };
}

/** Pull the first balanced top-level `{...}` JSON object out of arbitrary text. */
export function extractJsonObject(raw: string): string | undefined {
  const text = raw.trim().replace(/^```(?:json)?\s*/i, '').replace(/```\s*$/i, '');
  const start = text.indexOf('{');
  if (start < 0) return undefined;
  let depth = 0;
  let inStr = false;
  let esc = false;
  for (let i = start; i < text.length; i += 1) {
    const ch = text[i];
    if (inStr) {
      if (esc) esc = false;
      else if (ch === '\\') esc = true;
      else if (ch === '"') inStr = false;
      continue;
    }
    if (ch === '"') inStr = true;
    else if (ch === '{') depth += 1;
    else if (ch === '}') {
      depth -= 1;
      if (depth === 0) return text.slice(start, i + 1);
    }
  }
  return undefined;
}
