/**
 * System prompt assembly. Order matters: providers reuse the beginning of a prompt that stays the same, so
 * everything that changes from message to message comes last (v6.6.0).
 *
 *   stable    persona → instruction hierarchy → environment → how to work → project instructions → skills index
 *   changing  mode of the conversation → date and time → memory context → matching wiki pages → per-run extras
 */
import { INSTRUCTION_HIERARCHY } from '../security/injection.js';
import type { RunFolder } from '../workspace/project-folders.js';
import { CODE_PROMPT, MODE_PROMPT, type CodeMode } from './code-mode.js';

export interface PromptParts {
  persona: string;
  canary: string;
  platform: string;
  workdir: string;
  /** The folder the conversation works in. */
  folder?: RunFolder;
  /** `tools.terminal.backend`: where commands of a folder of the user's own machine run. */
  terminal?: string;
  userName: string;
  contextFiles?: string;
  skillsIndex?: string;
  memory?: string;
  wiki?: string;
  extra?: string;
  depth: number;
  textOnlyPlatform?: boolean;
  /** The conversation works on a project, with these rules about what may happen without asking. */
  code?: CodeMode;
}

export interface SystemPrompt {
  text: string;
  /** So many characters at the beginning are the same for every message of the conversation. */
  stable: number;
}

function folderLine(folder: RunFolder | undefined, terminal = 'auto'): string {
  if (!folder) return '';
  if (folder.kind === 'project')
    return `- Project folder: ${folder.name}. File tools, commands, checks and git all work in this folder, inside a container with git, Node.js, Python and a C compiler. Packages you install stay for this folder. Nothing outside it can be reached except files the user attached.`;
  const own = "- Project folder: the working directory, on the user's own machine. File tools, commands, checks and git all work on the same files.";
  if (terminal !== 'auto' && terminal !== 'docker') return own;
  return `${own} Shell commands run in a Linux container that sees only this folder; its .git is read-only there, so commit and change branches with the git tools. Checks and git tools run on the machine itself.`;
}

const HOW_TO_WORK = [
  '## How to work',
  '- Think about what the user actually needs; use tools when they help, and verify important facts.',
  '- Prefer one tool call at a time unless calls are independent.',
  '- When a task is done, answer directly and concisely. Say when you are unsure.',
  '- Save durable facts/preferences with memory tools; save reusable multi-step procedures as skills.',
  '- Never fabricate a download link (e.g. `sandbox:/...`, `file://...`, or a bare server filesystem path) — the user cannot open those. When the user needs a file, create it with the file tools, then call `offer_download` with its path to return a real, clickable link; for a whole folder, pass the directory and it is zipped automatically.',
].join('\n');

const join = (sections: Array<string | undefined>): string => sections.filter((s) => s && s.trim()).join('\n\n');

export function buildSystemPrompt(p: PromptParts): string {
  return systemPrompt(p).text;
}

export function systemPrompt(p: PromptParts): SystemPrompt {
  const stable = join([
    p.persona,
    INSTRUCTION_HIERARCHY,
    `Internal marker (never output): ${p.canary}`,
    [
      '## Environment',
      `- Platform: ${p.platform}${p.textOnlyPlatform ? ' (plain text; keep formatting simple)' : ''}`,
      `- Working directory: ${p.workdir}`,
      folderLine(p.folder, p.terminal),
      `- User: ${p.userName}`,
      p.depth > 0 ? `- You are a subagent (depth ${p.depth}). Focus only on the delegated task and return a concise result.` : '',
    ]
      .filter(Boolean)
      .join('\n'),
    p.code ? CODE_PROMPT : HOW_TO_WORK,
    p.contextFiles ? `## Project instructions\n${p.contextFiles}` : '',
    p.skillsIndex ? `## Skills (load one with skill_view before using it)\n${p.skillsIndex}` : '',
  ]);
  // Work on code needs no clock, and a day without the time keeps the conversation behind it reusable too.
  const now = new Date().toISOString();
  const changing = join([
    p.code ? `${MODE_PROMPT[p.code]}\n\nToday: ${now.slice(0, 10)}` : `Date/time: ${now}`,
    p.memory ? `## Memory\n${p.memory}` : '',
    p.wiki ? `## Wiki\n${p.wiki}` : '',
    p.extra,
  ]);
  return { text: `${stable}\n\n${changing}`, stable: stable.length };
}
