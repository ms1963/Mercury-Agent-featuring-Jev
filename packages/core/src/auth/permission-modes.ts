/**
 * Coding-agent permission modes (plan / default / auto-edit / yolo).
 *
 * A coarse, mode-based gate that classifies each tool call as `allow` / `ask` / `deny` / `defer`
 * from the tool identity and (for shell tools) the command string. It is layered on top of the
 * existing approval pipeline in the ToolExecutor (see `approve()`), NOT a parallel one:
 *   - a `deny` short-circuits the executor (the call is refused),
 *   - an `ask` forces the normal human/gate approval path (it adds an approval reason),
 *   - an `allow` auto-approves — but NEVER overrides the two standing safety invariants
 *     (untrusted-derived sensitive calls and the non-admin host-access boundary),
 *   - a `defer` leaves the decision entirely to the normal pipeline (used by `default` mode).
 *
 * In EVERY mode (including `yolo`) a small set of hard-deny shell patterns is blocked outright.
 *
 * Dependency-free: pure functions over Node strings; reuses {@link assessCommand} for the shell
 * risk gradation so there is a single source of truth for command danger.
 */
import { assessCommand } from '../security/commands.js';
import { overwritingPush, programs, withoutDocuments, type Program } from '../security/shell-programs.js';

export type PermissionMode = 'plan' | 'default' | 'auto-edit' | 'yolo';
export type PermissionDecision = 'allow' | 'ask' | 'deny' | 'defer';

/** Minimal tool descriptor the classifier needs (a subset of AnyTool, so it stays pure/testable). */
export interface PermissionToolInfo {
  name: string;
  toolset?: string;
  risk?: 'safe' | 'moderate' | 'dangerous';
  hostAccess?: boolean;
  sensitive?: boolean;
}

export interface PermissionVerdict {
  decision: PermissionDecision;
  reason: string;
}

/** Tools that run arbitrary host code / control processes. */
const SHELL_TOOLS = new Set(['terminal', 'process_start', 'execute_code', 'process_kill']);

/** Tools that mutate files in the workspace. */
const FILE_EDIT_TOOLS = new Set([
  'write_file',
  'edit_file',
  'multi_edit',
  'apply_patch',
  'move_file',
  'make_dir',
  'delete_file',
  'checkpoint_restore',
]);

/** Read-only / analysis tools (no file mutation, no host side effects). `run_checks`/`diagnostics`
 * shell out but do not change the workspace, so they count as read-only for `plan` mode. */
const READ_ONLY_TOOLS = new Set([
  'read_file',
  'list_dir',
  'find_files',
  'search_files',
  'file_info',
  'git_status',
  'git_diff',
  'git_log',
  'git_blame',
  'repo_map',
  'checkpoint_list',
  'diagnostics',
  'run_checks',
  'process_output',
  'process_list',
  // Phase 3 read-only remote/analysis tools.
  'pr_view',
  'pr_comments',
  'ci_status',
  'ci_logs',
  'issue_view',
  'docs_lookup',
  // Phase 4 read-only analysis tools (view_image reads a local image; package_info queries a public
  // registry). db_query and the notebook tools can mutate/execute, so they stay OUT of plan mode.
  'view_image',
  'package_info',
]);

type ToolKind = 'read' | 'edit' | 'shell' | 'other';

function toolKind(tool: PermissionToolInfo): ToolKind {
  if (SHELL_TOOLS.has(tool.name)) return 'shell';
  if (FILE_EDIT_TOOLS.has(tool.name)) return 'edit';
  if (READ_ONLY_TOOLS.has(tool.name)) return 'read';
  if (tool.risk === 'safe' && !tool.hostAccess) return 'read';
  if (tool.hostAccess) return 'shell';
  return 'other';
}

/** Extract a shell command string from a call's arguments, if this tool runs one. */
function commandOf(tool: PermissionToolInfo, args: Record<string, unknown>): string | undefined {
  if ((tool.name === 'terminal' || tool.name === 'process_start') && typeof args.command === 'string') return args.command;
  return undefined;
}

/**
 * Universal hard-deny shell patterns — blocked in EVERY mode, including yolo. These are irrecoverable
 * or shared-state-destroying actions, so they are never auto-approved regardless of mode.
 */
const HARD_DENY: Array<[string, RegExp]> = [
  ['recursive delete outside the workspace (rm -rf on /, ~, $HOME or ..)', /\brm\s+(?:(?:-[a-eg-qs-zA-QS-Z]*[rRf][a-zA-Z]*|--(?:recursive|force|no-preserve-root)?)\s+)+(\/|~|\$HOME|\/\*|\.\.)(\s|$)/],
  ['disk overwrite', /\bdd\s+[^|]*of=\/dev\//],
  ['fork bomb', /:\(\)\s*\{\s*:\|:&\s*\};:/],
  ['write to a block device', />\s*\/dev\/(sd|nvme|hd)/],
];

const DISK = /^(mkfs(\.\w+)?|fdisk|parted|wipefs)$/;
const POWER = /^(shutdown|reboot|halt|poweroff)$/;

/**
 * Rules about a program count where a program stands (v6.8.1): `git commit -m "Handle shutdown"`, `cat src/halt.ts`
 * and a README that mentions a forced push are harmless. When the program is a variable, the words around it decide.
 */
const HARD_DENY_PROGRAM: Array<[string, (p: Program, command: string) => boolean]> = [
  ['force git push (rewrites shared history)', overwritingPush],
  ['disk format', (p, all) => DISK.test(p.name) || (p.name.startsWith('$') && /\b(mkfs|fdisk|parted|wipefs)\b/.test(all))],
  [
    'system power-off (shutdown/reboot/halt)',
    (p, all) => POWER.test(p.name) || (p.name === 'init' && /^[06]$/.test(p.args[0] ?? '')) || (p.name === 'systemctl' && p.args.some((a) => POWER.test(a))) || (p.name.startsWith('$') && /\b(shutdown|reboot|halt|poweroff)\b/.test(all)),
  ],
];

/**
 * Split a (possibly compound) shell command into its individual commands so each part is inspected
 * separately: `&&`, `||`, `;`, `|`, newlines, and `$(...)` / backtick command substitutions.
 */
export function splitCommand(command: string): string[] {
  const parts: string[] = [];
  // Pull out command substitutions first, then strip their delimiters from the outer command.
  let outer = command;
  for (const m of command.matchAll(/\$\(([^()]*)\)/g)) parts.push(m[1]!);
  for (const m of command.matchAll(/`([^`]*)`/g)) parts.push(m[1]!);
  outer = outer.replace(/\$\([^()]*\)/g, ' ').replace(/`[^`]*`/g, ' ');
  for (const seg of outer.split(/\s*(?:&&|\|\||[;|&]|\n)\s*/)) {
    const s = seg.trim();
    if (s) parts.push(s);
  }
  return parts.length ? parts : [command.trim()];
}

/** First hard-deny reason matching ANY part of a compound command, or undefined. */
export function hardDeny(command: string): string | undefined {
  const text = withoutDocuments(command);
  for (const part of splitCommand(text)) {
    for (const [why, re] of HARD_DENY) if (re.test(part)) return why;
  }
  for (const p of programs(text)) {
    for (const [why, is] of HARD_DENY_PROGRAM) if (is(p, text)) return why;
  }
  return undefined;
}

/** Highest command-risk level across all parts of a compound command. */
function compoundRisk(command: string): 'safe' | 'moderate' | 'dangerous' {
  let level: 'safe' | 'moderate' | 'dangerous' = 'safe';
  for (const part of splitCommand(command)) {
    const r = assessCommand(part).level;
    if (r === 'dangerous') return 'dangerous';
    if (r === 'moderate') level = 'moderate';
  }
  return level;
}

/**
 * Classify a tool call under a permission mode. Pure: no I/O, no side effects.
 * The caller (ToolExecutor) enforces the verdict while preserving the standing safety invariants.
 */
export function classifyPermission(mode: PermissionMode, tool: PermissionToolInfo, args: Record<string, unknown> = {}): PermissionVerdict {
  const cmd = commandOf(tool, args);

  // (1) Universal hard-deny — applies to every mode, including yolo.
  if (cmd) {
    const why = hardDeny(cmd);
    if (why) return { decision: 'deny', reason: `blocked command: ${why}` };
  }

  const kind = toolKind(tool);

  if (mode === 'yolo') {
    return { decision: 'allow', reason: 'yolo mode — auto-approved (hard-deny safety rules still enforced)' };
  }

  if (mode === 'plan') {
    if (kind === 'read') return { decision: 'allow', reason: 'plan mode — read-only tool' };
    return {
      decision: 'deny',
      reason: `plan mode is read-only; "${tool.name}" would modify files or run host commands — switch to auto-edit/default to make changes`,
    };
  }

  if (mode === 'auto-edit') {
    if (kind === 'read') return { decision: 'allow', reason: 'auto-edit mode — read-only tool' };
    if (kind === 'edit') return { decision: 'allow', reason: 'auto-edit mode — file edit auto-approved' };
    if (kind === 'shell') {
      if (cmd) {
        const risk = compoundRisk(cmd);
        return risk === 'safe'
          ? { decision: 'allow', reason: 'auto-edit mode — safe shell command auto-approved' }
          : { decision: 'ask', reason: `auto-edit mode — ${risk} shell command needs approval` };
      }
      return { decision: 'ask', reason: `auto-edit mode — "${tool.name}" runs host code; approval required` };
    }
    return { decision: 'ask', reason: `auto-edit mode — "${tool.name}" acts outside the workspace; approval required` };
  }

  // default mode: no extra mode gating — defer to the normal approval pipeline.
  return { decision: 'defer', reason: 'default mode — normal approval pipeline' };
}
