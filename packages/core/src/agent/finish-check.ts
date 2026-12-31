/**
 * Whether the changes of a run were checked (v6.6.0, code mode).
 *
 * The log notes which files were changed and which checks ran after that. When the model wants to end the run
 * while changes are unchecked, or while a check fails, it is told so and goes on. That happens at most twice:
 * a project may have no checks that run here, or fail for reasons that have nothing to do with the change. What
 * was found goes with the result of the run, so that the person sees it without trusting the text of the answer.
 */
import { extname, basename } from 'node:path';
import { UndoStore } from '../autonomy/undo.js';
import { named, unwrap } from '../security/shell-programs.js';
import { readShell } from '../security/shell-words.js';
import type { ToolResult } from '../tools/types.js';

/** What a check looks at. Two checks of one kind stand for each other: the later one counts. */
export type CheckKind = 'test' | 'lint' | 'types' | 'build' | 'format' | 'check';
/** ran: it ran, but its exit code is not known (its output went through a pipe). */
export type CheckStatus = 'passed' | 'failed' | 'ran';

/** What `run_checks` and `diagnostics` report as data. */
export interface CheckReport {
  kind: CheckKind;
  command: string;
  /** missing: the program is not installed where the checks run. */
  status: CheckStatus | 'missing';
}

export interface CheckSummary {
  /** unchecked: files changed after the last check, or no check ran at all. */
  state: CheckStatus | 'unchecked';
  /** Last result of each kind. */
  checks: Array<{ kind: CheckKind; status: CheckStatus }>;
  /** Number of changed files that need a check. */
  files: number;
}

/** Tells whether the project has checks at all. Provided by the tools package. */
export type ProjectChecks = () => Promise<boolean>;

const MAX_REMINDERS = 2;
/** Files no test or compiler looks at. */
const NO_CHECK = new Set(['.md', '.markdown', '.txt', '.rst', '.adoc', '.png', '.jpg', '.jpeg', '.gif', '.svg', '.webp', '.ico', '.pdf', '.csv', '.log', '.woff', '.woff2']);
const NO_CHECK_NAME = /^(license|licence|notice|authors|changelog|readme|\.gitignore|\.gitattributes|\.editorconfig)(\..*)?$/i;

const needsCheck = (path: string): boolean => !NO_CHECK.has(extname(path).toLowerCase()) && !NO_CHECK_NAME.test(basename(path));

/** The beginning of a command, and what kind of check it is. The first match counts. */
const COMMANDS: Array<[RegExp, CheckKind]> = [
  [/^(npm|yarn|pnpm|bun)( run)? (test|tests|t|unit|e2e)\b/, 'test'],
  [/^(npm|yarn|pnpm|bun)( run)? lint\b/, 'lint'],
  [/^(npm|yarn|pnpm|bun)( run)? (typecheck|type-check|types|check-types|tsc)\b/, 'types'],
  [/^(npm|yarn|pnpm|bun)( run)? (build|compile)\b/, 'build'],
  [/^(npm|yarn|pnpm|bun)( run)? (check|verify|ci-check)\b/, 'check'],
  [/^(vitest|jest|mocha|ava|tap|karma|playwright test|cypress run)\b/, 'test'],
  [/^node( --\S+)* --test\b/, 'test'],
  [/^(eslint|biome|oxlint|stylelint|shellcheck|ruff|flake8|pylint|golangci-lint|rubocop|cargo clippy|hadolint|ktlint|checkstyle)\b/, 'lint'],
  [/^(tsc|vue-tsc|mypy|pyright|cargo check|go vet)\b/, 'types'],
  [/^(pytest|py\.test|unittest|tox|nox|cargo test|go test|dotnet test|swift test|ctest|rspec|rake test|rails test|phpunit|composer test|php artisan test|deno test|flutter test|dart test|mix test|sbt test|make (test|check)|just test)\b/, 'test'],
  [/^(make lint|just lint|deno lint)\b/, 'lint'],
  [/^(mvnw?|gradlew?)( \S+)* (test|check|verify|package|install|build)\b/, 'test'],
  [/^(mvnw?|gradlew?)( \S+)* (compile|test-compile|classes|assemble)\b/, 'build'],
  [/^(cargo build|go build|dotnet build|swift build|make( all| build)?$|cmake --build|javac|gcc|g\+\+|clang|clang\+\+|py_compile|compileall|node --check|sbt compile|mix compile)\b/, 'build'],
];

/** Asks a program about itself instead of checking something: `tsc --version`, `jest --listTests`. */
const ONLY_ASKS = /^--(version|help|init|listTests|list-tests|list|collect-only|co|print-config|showConfig|show-config)$/;
const ASKS_ALONE = /^-[vVh]$/;

/** The check one simple command runs, or undefined. */
function kindOf(words: string[]): CheckKind | undefined {
  let w = unwrap(words);
  while (w.length && /^(npx|bunx|pnpx|uvx|exec|--yes|-y|--no-install|--)$/.test(w[0]!)) w = unwrap(w.slice(1));
  if (!w.length || w.slice(1).some((a) => ONLY_ASKS.test(a)) || (w.length === 2 && ASKS_ALONE.test(w[1]!))) return undefined;
  const program = w[0]!.split('/').pop()!;
  if (/^(npm|pnpm|yarn|bun)$/.test(program)) {
    // `npm --prefix web test`, `pnpm -r test`, `yarn workspace a test`
    const verbs = named({ name: program, args: w.slice(1) });
    w = [program, ...(program === 'yarn' && verbs[0] === 'workspace' ? verbs.slice(2) : verbs)];
  }
  if (/^(pnpm|yarn|uv|poetry|pdm|hatch|bundle|npm|bun)$/.test(w[0]!) && /^(exec|run|dlx|x)$/.test(w[1] ?? '') && COMMANDS.some(([re]) => re.test(w.slice(2).join(' ')))) w = w.slice(2);
  if (/^python[\d.]*$/.test(w[0]!) && w[1] === '-m') w = w.slice(2);
  if (/^python[\d.]*$/.test(w[0]!) && /(^|\/)manage\.py$/.test(w[1] ?? '') && w[2] === 'test') return 'test';
  if (w[0] === 'node' && /node_modules\/(\.bin\/)?[\w.-]+/.test(w[1] ?? '')) w = [/node_modules\/(?:\.bin\/)?([\w.-]+)/.exec(w[1]!)![1]!, ...w.slice(2)];
  const text = [w[0]!.split('/').pop(), ...w.slice(1)].join(' ');
  return COMMANDS.find(([re]) => re.test(text))?.[1];
}

/** The checks a shell command runs, or undefined. */
export function checkOf(command: string): { kinds: CheckKind[]; piped: boolean } | undefined {
  const { parts, opaque } = readShell(command);
  const kinds = [...new Set(parts.map((p) => kindOf(p.words)).filter((k) => k !== undefined))];
  if (!kinds.length) return undefined;
  // Of a pipe or a list only the exit code of its last command is known, and `npm test || true` never fails.
  const bare = command.trim().replace(/\\\n/g, ' ').replace(/'[^']*'|"[^"]*"/g, '');
  return { kinds, piped: opaque || /[^|]\|[^|]|\|\||[;\n]/.test(bare) };
}

export class WorkLog {
  /** Changed since the last check. */
  private open = new Set<string>();
  private changed = new Set<string>();
  private checks = new Map<CheckKind, CheckStatus>();
  private reminders = 0;
  /** Counts what happened, to see whether a reminder had any effect. */
  private events = 0;
  private remindedAt = -1;

  /** Look at a finished call. */
  note(tool: string, args: Record<string, unknown>, result: ToolResult | undefined): void {
    if (!result) return;
    const reports = (result.data as { checks?: CheckReport[] } | undefined)?.checks;
    if (Array.isArray(reports)) {
      for (const r of reports) if (r.status !== 'missing') this.ran(r.kind, r.status);
      return;
    }
    // First what the command changed, then what it checked: `npm test` that writes a snapshot was a check.
    for (const f of result.fileChanges ?? []) this.edited(f.path);
    if (tool === 'terminal' && typeof args.command === 'string') {
      const check = checkOf(args.command);
      const code = (result.data as { exitCode?: number | null } | undefined)?.exitCode;
      // Of `npm run lint && npm test` that failed nobody knows which one it was: both have to pass again.
      if (check && code !== 127) for (const kind of check.kinds) this.ran(kind, check.piped || typeof code !== 'number' ? 'ran' : code === 0 ? 'passed' : 'failed');
      return;
    }
    if (!result.isError) for (const path of UndoStore.targets(tool, args) ?? []) this.edited(path);
  }

  private edited(path: string): void {
    if (!needsCheck(path)) return;
    this.events++;
    this.open.add(path);
    this.changed.add(path);
    // What passed says nothing about the new state. What failed stays a failure until it passes.
    for (const [kind, status] of this.checks) if (status !== 'failed') this.checks.delete(kind);
  }

  private ran(kind: CheckKind, status: CheckStatus): void {
    if (kind === 'format') return;
    this.events++;
    this.checks.set(kind, status);
    this.open.clear();
  }

  /** What is still to do before the run may end, as a message to the model. */
  async reminder(hasChecks: ProjectChecks | undefined): Promise<string | undefined> {
    const now = this.summary();
    if (!now || (now.state !== 'unchecked' && now.state !== 'failed')) return undefined;
    if (this.reminders >= MAX_REMINDERS || this.remindedAt === this.events) return undefined;
    if (now.state === 'unchecked' && !this.checks.size && hasChecks && !(await hasChecks().catch(() => true))) return undefined;
    this.reminders++;
    this.remindedAt = this.events;
    if (now.state === 'failed') {
      const failed = now.checks.filter((c) => c.status === 'failed').map((c) => c.kind);
      return `[Mercury] Not finished: the last result of ${failed.join(' and ')} is a failure. Repair it and check again. If your change is not the cause, or you cannot repair it, give the final answer and say plainly what fails and why.`;
    }
    const files = [...this.open].map((f) => basename(f));
    const names = `${files.slice(0, 5).join(', ')}${files.length > 5 ? ` and ${files.length - 5} more` : ''}`;
    return `[Mercury] Not finished: ${names} changed after the last check. Run run_checks, or the test that covers the change, now. Repair what you broke, then give the final answer. If nothing here can check it, give the final answer and say that it is unchecked.`;
  }

  /** undefined when nothing was changed that a check could look at. */
  summary(): CheckSummary | undefined {
    if (!this.changed.size) return undefined;
    const checks = [...this.checks].map(([kind, status]) => ({ kind, status }));
    const has = (s: CheckStatus) => checks.some((c) => c.status === s);
    const state = this.open.size || !checks.length ? 'unchecked' : has('failed') ? 'failed' : has('passed') ? 'passed' : 'ran';
    return { state, checks, files: this.changed.size };
  }
}

const NAMES: Record<CheckKind, string> = { test: 'tests', lint: 'linter', types: 'types', build: 'build', format: 'formatting', check: 'checks' };

/** The result of the checks as one line for a terminal or an editor. */
export function checkLine(check: CheckSummary | undefined): string | undefined {
  if (!check) return undefined;
  const names = (status?: CheckStatus): string => check.checks.filter((c) => !status || c.status === status).map((c) => NAMES[c.kind]).join(', ');
  if (check.state === 'passed') return `Checked: ${names('passed')} passed`;
  if (check.state === 'failed') return `Check failed: ${names('failed')}`;
  if (check.state === 'ran') return `Checks ran, but the result is not certain: ${names()}`;
  return `Changed files without a check: ${check.files}`;
}
