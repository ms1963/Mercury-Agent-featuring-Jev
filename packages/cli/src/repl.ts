/**
 * Interactive chat REPL. Every line goes through the CommandProcessor, so slash
 * commands (/new /reset /model /retry /undo /stop /compress /usage /insights
 * /skills /rollback /help, and /<skill>) behave exactly like in the web UI.
 * Risky tool calls prompt for approval in the terminal.
 */
import { createInterface } from 'node:readline/promises';
import { cutOffNote, localRunFolder, looksLikeProject, type AgentStatus, type Principal, type RunFolder } from '@mercury/core';
import type { Mercury } from '@mercury/runtime';
import { createStatusRenderer, shouldReleaseLine } from './status-line.js';

const c = {
  dim: (s: string) => (process.stdout.isTTY ? `\x1b[2m${s}\x1b[0m` : s),
  cyan: (s: string) => (process.stdout.isTTY ? `\x1b[36m${s}\x1b[0m` : s),
  yellow: (s: string) => (process.stdout.isTTY ? `\x1b[33m${s}\x1b[0m` : s),
};

export interface ChatOptions {
  model?: string;
  sessionId?: string;
  pattern?: string;
  personality?: string;
  /** Folder on this computer the conversation works in. */
  folder?: RunFolder;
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


/** One turn with streaming output. Returns the session id. */
export async function chatOnce(m: Mercury, principal: Principal, input: string, opts: ChatOptions, signal?: AbortSignal): Promise<string> {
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
    if (!streamed || r.command) process.stdout.write(r.output);
    process.stdout.write('\n');
    const cut = cutOffNote(r.run?.cutOff);
    if (cut) process.stderr.write(c.yellow(`  ${cut}\n`));
    if (r.run) process.stderr.write(c.dim(`  [${r.run.model ?? ''} · ${r.run.pattern} · ${r.run.usage.inputTokens + r.run.usage.outputTokens} tokens]\n`));
    return r.sessionId;
  } finally {
    status.stop();
    offTool();
    offStatus();
  }
}

export async function repl(m: Mercury, principal: Principal, opts: ChatOptions): Promise<void> {
  const rl = createInterface({ input: process.stdin, output: process.stdout, terminal: process.stdin.isTTY });
  m.approvals.setHandler('cli', async (req) => {
    const ans = await rl.question(c.yellow(`\n⚠ ${req.title} [${req.risk}]\n  ${req.detail.slice(0, 400)}\n  [y/N] `));
    return /^y(es)?$/i.test(ans.trim());
  });
  console.log(c.cyan('Mercury') + c.dim(' — type a message, /help for commands, Ctrl+D to exit.'));
  if (opts.folder) console.log(c.dim(`Working in ${opts.folder.dir}`));
  let sessionId = opts.sessionId;
  let current: AbortController | undefined;
  rl.on('SIGINT', () => {
    if (current) current.abort();
    else rl.close();
  });
  for (;;) {
    let line: string;
    try {
      line = await rl.question(c.cyan('› '));
    } catch {
      break; // stdin closed
    }
    if (!line.trim()) continue;
    if (['/exit', '/quit'].includes(line.trim())) break;
    current = new AbortController();
    try {
      sessionId = await chatOnce(m, principal, line, { ...opts, sessionId }, current.signal);
    } catch (err) {
      console.error(c.yellow(`Error: ${(err as Error).message}`));
    }
    current = undefined;
  }
  rl.close();
}
