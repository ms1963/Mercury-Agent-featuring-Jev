/**
 * Tool contract. Built-in tools, polyglot tools, MCP tools and plugin tools all
 * implement this interface and are executed through the ToolExecutor pipeline.
 */
import type { ZodType } from 'zod';
import type { Principal } from '../types/common.js';
import type { Attachment, JsonSchema } from '../types/messages.js';
import type { ToolServices } from './services.js';
import type { ToolTrafficState } from './tool-state.js';
import type { RunFolder } from '../workspace/project-folders.js';
import type { CodeRun, Remember } from '../agent/code-mode.js';

export type ToolRisk = 'safe' | 'moderate' | 'dangerous';

export interface ToolResult {
  content: string;
  data?: unknown;
  attachments?: Attachment[];
  isError?: boolean;
  /**
   * `true`: treat this result as untrusted even if the tool is not flagged `untrustedOutput`.
   * `false` on an error: Mercury wrote this text itself and it holds nothing from outside ("No such file: a.txt"),
   * so it is neither screened nor marked as untrusted. Never set it on a text that contains a server's answer, a
   * page, the output of a program or a caught error that may carry one. Ignored on results that are not errors.
   */
  untrusted?: boolean;
  /** Files a command changed, with their earlier content, so that the run can be undone (v6.6.0). */
  fileChanges?: FileChange[];
}

/** One file as it was before a command changed, made or deleted it. */
export interface FileChange {
  /** Absolute path, with no link in its folder at the time of the change. */
  path: string;
  /** A copy of the earlier content. Missing: the file did not exist. */
  before?: string;
  /** The rights of the file before, as in `chmod`. */
  mode?: number;
}

/** What a call would change, for the person who decides. */
export interface ChangePreview {
  /** File the change is about, relative to the folder. */
  path: string;
  /** Lines with a sign in front: `+` added, `-` removed, a blank for context, `@` for a gap. */
  lines: string[];
  /** All added and removed lines, also those left out. */
  added: number;
  removed: number;
  /** Lines left out at the end. */
  more?: number;
}

export interface ApprovalRequest {
  title: string;
  detail: string;
  risk: ToolRisk;
  tool?: string;
  args?: unknown;
  /** Id of the tool call this is about, so that a front-end can show the question at the call. */
  callId?: string;
  /** Only an admin may resolve this request (e.g. host-level execution by a non-admin user). */
  requireAdmin?: boolean;
  /** Optional per-request wait before timing out (ms); overrides the service default. Used by the
   *  code-execution gate so a human has longer to review code than a routine approval (v5.5.0). */
  timeoutMs?: number;
  /** Optional category tag surfaced to front-ends (e.g. 'code' → render an inline code-approval card). */
  kind?: string;
  /** What the call would change (code mode). */
  preview?: ChangePreview[];
  /** Offers "do not ask again in this conversation", and says what that covers (code mode). */
  remember?: Remember;
}

/** Where the changes of a run belong: subagents have a run and a conversation of their own that nobody sees. */
export interface RootRun {
  runId: string;
  sessionId: string;
}

export interface ToolContext {
  principal: Principal;
  runId?: string;
  sessionId?: string;
  /** Front-end the run came from: cli, web, telegram, mcp, scheduler... */
  platform: string;
  /** Chat/channel id on the platform (gateway runs) — default delivery target. */
  chatId?: string;
  signal?: AbortSignal;
  /** Working directory for file/terminal tools (inside the path jail). */
  workdir: string;
  /** The folder this run works in (v6.5.0): commands, checks and git run where its files are. */
  folder?: RunFolder;
  /** Set when the conversation is in code mode (v6.6.0): what may happen without asking. */
  code?: CodeRun;
  /** The run a person started and its conversation; for a subagent those of the run at the top (v6.8.0). */
  root?: RootRun;
  /** Subagent depth (0 = top-level agent). */
  depth: number;
  /** Toolsets this agent may use (subagents get restricted sets). Undefined = all enabled. */
  allowedToolsets?: string[];
  /** Active personality/agent profile name — its permission profile also applies to tool authz. */
  personality?: string;
  services: ToolServices;
  emit(type: string, data: Record<string, unknown>): void;
  /** Ask a human (or the configured policy) for approval. 'always' (yes, and do not ask again) only when `req.remember` offers it. */
  requestApproval(req: ApprovalRequest): Promise<boolean | 'always'>;
  /**
   * Whether an approval on this run's platform can realistically be answered (an interactive handler
   * is registered, or the platform is declared API-answerable). When false, the executor avoids the
   * dead human-wait and applies the configured `unattended` fast-path instead. Optional so older
   * contexts (and tests) default to the answerable/human path.
   */
  approvalAnswerable?(): boolean;
}

export interface Tool<A = Record<string, unknown>> {
  name: string;
  description: string;
  toolset: string;
  /** JSON schema sent to the LLM. */
  parameters: JsonSchema;
  /** Optional zod schema for strict validation of arguments. */
  schema?: ZodType<A>;
  risk: ToolRisk;
  /** Output comes from outside (web, files, mail, MCP) → screened and spotlighted as untrusted, errors included. */
  untrustedOutput?: boolean;
  /** Acts on the outside world (writes, sends, executes). Gated when context is untrusted. */
  sensitive?: boolean;
  /**
   * Runs code/commands directly on the host (not confined by the path jail). Calls by non-admin
   * principals are governed by `tools.hostAccess.nonAdmin` (default: admin approval required).
   */
  hostAccess?: boolean;
  /**
   * Least-privilege capability this tool requires. When set (and the grant broker is enabled),
   * the call is DENIED unless the running task holds a live, scoped grant for this capability —
   * the agent never holds standing keys. Optional derivation of the scope value from the call's
   * arguments (e.g. the target domain/account) to match a narrowly-scoped grant.
   */
  capability?: string;
  capabilityScope?: (args: A, ctx: ToolContext) => string | undefined;
  /** Return a reason string (or true) when this specific call needs approval. */
  needsApproval?: (args: A, ctx: ToolContext) => string | boolean | undefined;
  /**
   * What the call would change, shown to the person who has to allow it (code mode). Throws when the call can
   * not work: nobody is asked about a change that would fail anyway.
   */
  preview?: (args: A, ctx: ToolContext) => Promise<ChangePreview[]>;
  timeoutMs?: number;
  /**
   * How long this very call may take, for tools that take a time limit as an argument or run several
   * programs one after the other. Wins over `timeoutMs` and `agent.toolTimeoutMs`. Without it a command
   * allowed to run ten minutes was cut off after the general minute (v6.5.0).
   */
  timeoutFor?: (args: A, ctx: ToolContext) => number | undefined;
  /** Max characters of output passed back to the model. */
  maxOutputChars?: number;
  /** Where the tool comes from (builtin, polyglot, mcp:<server>, plugin:<name>). */
  source?: string;
  /**
   * Traffic-light state when no admin override is set (v5.18.0), e.g. 'yellow' for a plugin tool that
   * should ask for approval until an admin runs `mercury tools state <tool> green`. The built-in RED
   * defaults (exec toolset, delete_file) still win. Unset = green.
   */
  defaultState?: ToolTrafficState;
  execute(args: A, ctx: ToolContext): Promise<ToolResult | string>;
}

/**
 * Existential tool type for heterogeneous registries/arrays holding tools with
 * differing argument types. TypeScript cannot express this without `any`: the
 * argument `A` appears both contravariantly (`needsApproval`, `execute`) and
 * invariantly (`schema: ZodType<A>`), so neither `unknown` nor `never` makes a
 * concrete `Tool<Specific>` assignable in both directions. `any` here is confined
 * to the container boundary; each concrete tool keeps its precise `A` via `defineTool`.
 */
// eslint-disable-next-line @typescript-eslint/no-explicit-any -- existential container; see comment above
export type AnyTool = Tool<any>;

/** Helper for defining tools with type inference. */
export function defineTool<A>(tool: Tool<A>): Tool<A> {
  return tool;
}
