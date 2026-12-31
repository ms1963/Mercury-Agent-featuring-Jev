/**
 * Interactive chat REPL. Every line goes through the CommandProcessor, so slash
 * commands (/new /reset /model /retry /undo /stop /compress /usage /insights
 * /skills /rollback /help, and /<skill>) behave exactly like in the web UI.
 * Risky tool calls prompt for approval in the terminal.
 */
import { createInterface } from 'node:readline/promises';
import {
  CODE_MODES, changesLine, checkLine, cutOffNote, isCodeMode, limitNote, localRunFolder, looksLikeProject,
  smallModelText, type AgentStatus, type ApprovalAnswer, type ChangePreview, type CodeMode, type PendingApproval, type Principal, type RunFolder, type TurnOutput,
} from '@mercury/core';
import { missingServers, type Mercury } from '@mercury/runtime';
import { createStatusRenderer, shouldReleaseLine } from './status-line.js';

const paint = (code: number) => (s: string) => (process.stdout.isTTY && !process.env.NO_COLOR ? `\x1b[${code}m${s}\x1b[0m` : s);
const c = { bold: paint(1), dim: paint(2), red: paint(31), green: paint(32), yellow: paint(33), cyan: paint(36) };

export interface ChatOptions {
  model?: string;
  sessionId?: string;
  pattern?: string;
  personality?: string;
  /** Folder on this computer the conversation works in. */
  folder?: RunFolder;
  /** Work on the folder in code mode. Undefined: as the conversation keeps it. */
  codeMode?: CodeMode | null;
}

/**
 * The folder a chat works in: the one named with `--folder`, or the current one when it looks like a software
 * project. Undefined with `--no-folder` and anywhere else.
 */
export function chatFolder(m: Mercury, flags: Record<string, string | boolean>, cwd = process.cwd()): RunFolder | undefined {
  if (flags['no-folder']) return undefined;
  const named = typeof flags.folder === 'string' ? flags.folder : undefined;
  if (flags.folder && !named) throw new Error('--folder needs a folder, for example --folder ~/projects/my-app');
  if (!named && !looksLikeProject(cwd)) return undefined;
  const folder = localRunFolder(named ?? cwd, m.config.dataDir, m.config.tools.jail.roots);
  if (named && !folder) throw new Error(`Mercury cannot work in ${named}: it is no folder, it holds your whole home folder or Mercury's own data, or tools.jail.roots does not allow it`);
  return folder;
}

/** What `mercury code` was asked for: the folder, which need not look like a project, and the mode. */
export function codeOptions(m: Mercury, flags: Record<string, string | boolean>, cwd = process.cwd(), standard?: CodeMode): { folder: RunFolder; codeMode: CodeMode } {
  const named = typeof flags.mode === 'string' ? flags.mode.toLowerCase() : undefined;
  if (flags.mode && !isCodeMode(named)) throw new Error(`--mode needs one of ${CODE_MODES.join(', ')}`);
  const short = CODE_MODES.filter((mode) => flags[mode] === true);
  if (short.length + (named ? 1 : 0) > 1) throw new Error('Choose one mode: --plan, --ask or --auto');
  if (flags['no-folder']) throw new Error('mercury code works on a folder. For a conversation without one use mercury chat --no-folder');
  const folder = chatFolder(m, { ...flags, folder: flags.folder ?? cwd }, cwd)!;
  const usual = m.config.tools.codeMode.default;
  return { folder, codeMode: (named as CodeMode | undefined) ?? short[0] ?? standard ?? (usual === 'off' ? 'ask' : usual) };
}

/** A change as it is shown before the question: removed lines red, added ones green. */
export function previewText(files: ChangePreview[]): string {
  const colour = (line: string): string => (line[0] === '+' ? c.green(line) : line[0] === '-' ? c.red(line) : c.dim(line[0] === '@' ? '...' : line));
  return files.map((f) => [c.bold(f.path), ...f.lines.map(colour), ...(f.more ? [c.dim(`... ${f.more} more lines`)] : [])].join('\n')).join('\n\n');
}

/** The answer of `/changes` in colour: the lines of a file as in {@link previewText}, its name bold. */
export const changesText = (text: string): string =>
  text.split('\n').map((l) => (/^[AMD] /.test(l) ? c.bold(l) : l[0] === '+' ? c.green(l) : l[0] === '-' ? c.red(l) : l)).join('\n');

/** What the question offers besides yes and no. */
function alwaysText(req: PendingApproval): string | undefined {
  const r = req.remember;
  if (!r) return undefined;
  return r.kind === 'edit' ? 'all file changes' : r.kind === 'exact' ? 'always this command' : `always ${r.what}`;
}

/** Ask in the terminal. `question` shows a text and reads a line. */
export async function askInTerminal(req: PendingApproval, question: (text: string) => Promise<string>): Promise<ApprovalAnswer> {
  const always = alwaysText(req);
  const body = req.preview?.length ? previewText(req.preview) : req.detail.slice(0, req.remember ? 3000 : 400);
  const choices = always ? `[y] yes  [a] ${always}  [N] no ` : '[y/N] ';
  const answer = (await question(`\n${c.yellow(`⚠ ${req.title} [${req.risk}]`)}\n${body.replace(/^/gm, '  ')}\n  ${c.yellow(choices)}`)).trim();
  if (always && /^a(lways|ll)?$/i.test(answer)) return 'always';
  return /^y(es)?$/i.test(answer);
}

/** Lets a single message ask, too, when somebody sits in front of the terminal. */
export function answerInTerminal(m: Mercury): void {
  if (!process.stdin.isTTY || !process.stdout.isTTY) return;
  m.approvals.setHandler('cli', async (req) => {
    const rl = createInterface({ input: process.stdin, output: process.stdout });
    try {
      return await askInTerminal(req, (text) => rl.question(text));
    } finally {
      rl.close();
    }
  });
}

/** One turn with streaming output. */
export async function chatOnce(m: Mercury, principal: Principal, input: string, opts: ChatOptions, signal?: AbortSignal): Promise<TurnOutput> {
  let streamed = false;
  // Live single-line agent status (spinner + traffic light + ticking elapsed), fed by the
  // derived `agent.status` events. Degrades to plain lines on a non-TTY and honours NO_COLOR.
  const status = createStatusRenderer({ stream: process.stderr });
  const offTool = m.bus.on('tool.call', (e) => {
    if (e.userId === principal.userId || !e.userId) status.log(c.dim(`  ⚙ ${String(e.data.name)}`));
  });
  const offStatus = m.bus.on('agent.status', (e) => {
    if (e.userId && e.userId !== principal.userId) return;
    const s = e.data as unknown as AgentStatus;
    // Release the live line before the model streams its answer so stdout output stays clean.
    if (shouldReleaseLine(s.phase)) status.stop();
    else status.update(s);
  });
  try {
    const r = await m.commands.handle({
      principal, input, platform: 'cli', signal, ...opts,
      onDelta: (t: string) => {
        if (!streamed) status.stop();
        streamed = true;
        process.stdout.write(t);
      },
    });
    status.stop();
    if (!streamed || r.command) process.stdout.write(r.command === 'changes' ? changesText(r.output) : r.output);
    process.stdout.write('\n');
    const cut = cutOffNote(r.run?.cutOff);
    if (cut) process.stderr.write(c.yellow(`  ${cut}\n`));
    if (r.run?.limit) process.stderr.write(c.yellow(`  ${limitNote(r.run.limit)}\n`));
    if (r.run) process.stderr.write(c.dim(`  [${r.run.model ?? ''} · ${r.run.pattern} · ${r.run.usage.inputTokens + r.run.usage.outputTokens} tokens]\n`));
    if (r.run?.changes) process.stderr.write(c.cyan(`  ${changesLine(r.run.changes)}`) + c.dim('  /changes shows them\n'));
    const check = r.run?.check;
    if (check) process.stderr.write((check.state === 'passed' ? c.green : check.state === 'failed' ? c.red : c.yellow)(`  ${checkLine(check)}\n`));
    return r;
  } finally {
    status.stop();
    offTool();
    offStatus();
  }
}

export async function repl(m: Mercury, principal: Principal, opts: ChatOptions, rl = createInterface({ input: process.stdin, output: process.stdout, terminal: process.stdin.isTTY })): Promise<void> {
  m.approvals.setHandler('cli', (req) => askInTerminal(req, (text) => rl.question(text)));
  console.log(c.cyan('Mercury') + c.dim(' — type a message, /help for commands, Ctrl+D to exit.'));
  if (opts.folder) console.log(c.dim(`Working in ${opts.folder.dir}`));
  let { sessionId, codeMode, model } = opts;
  if (opts.folder) {
    const now = m.agent.modelInUse(model ?? (sessionId ? m.memory.episodic.getSession(sessionId)?.model : undefined), true, principal.userId);
    console.log(c.dim(`Model: ${now}. /model shows and changes it, /model code <provider/model> sets yours for all work on code.${smallModelText(now)}`));
  }
  if (codeMode) console.log(c.dim(`Code mode: ${codeMode}. /code plan, /code ask or /code auto changes it.`));
  if (codeMode && opts.folder) {
    const { enabled, servers } = m.config.tools.codeMode.languageServers;
    const missing = enabled ? missingServers(opts.folder.dir, m.config.dataDir, servers) : [];
    for (const s of missing) console.log(c.dim(`No language server for ${s.name} is here; with one, definitions, uses and errors are found at once: ${s.install.how}`));
  }
  let current: AbortController | undefined;
  rl.on('SIGINT', () => {
    if (current) current.abort();
    else rl.close();
  });
  for (;;) {
    let line: string;
    try {
      line = await rl.question(c.cyan(codeMode ? `${codeMode} › ` : '› '));
    } catch {
      break; // stdin closed
    }
    if (!line.trim()) continue;
    if (['/exit', '/quit'].includes(line.trim())) break;
    current = new AbortController();
    try {
      const r = await chatOnce(m, principal, line, { ...opts, sessionId, codeMode, model }, current.signal);
      sessionId = r.sessionId;
      const chosen = (r.data ?? {}) as { code?: CodeMode | null; model?: string | null };
      if (chosen.code !== undefined) codeMode = chosen.code; // `/code`
      if (chosen.model !== undefined) model = undefined; // `/model`: the conversation has its own now, --model is over
    } catch (err) {
      console.error(c.yellow(`Error: ${(err as Error).message}`));
    }
    current = undefined;
  }
  rl.close();
}
