/**
 * `.gitignore` rules for the tools that look through a folder (v6.5.0). Without them a search spends its
 * file limit on build output and never reaches the sources.
 *
 * Covers what `.gitignore` files use: comments, `!` exceptions, `/` at the start or in the middle (relative
 * to the file), `/` at the end (folders only), `*`, `?`, `[...]`, `**` and `\` before a special character.
 */
import { lstatSync, realpathSync } from 'node:fs';
import { readSafely } from '@mercury/core';
import { join, relative, sep } from 'node:path';

interface Rule {
  re: RegExp;
  dirOnly: boolean;
  negated: boolean;
}

export interface IgnoreFile {
  dir: string;
  rules: Rule[];
}

export function parseIgnore(text: string): Rule[] {
  const rules: Rule[] = [];
  for (const raw of text.split(/\r?\n/)) {
    let line = raw.replace(/(?<!\\)\s+$/, '');
    if (!line || line.startsWith('#')) continue;
    const negated = line.startsWith('!');
    if (negated) line = line.slice(1);
    const dirOnly = line.endsWith('/');
    if (dirOnly) line = line.slice(0, -1);
    const anchored = line.includes('/');
    if (line.startsWith('/')) line = line.slice(1);
    if (!line) continue;
    const body = globSource(line);
    if (body === undefined) continue;
    rules.push({ re: new RegExp(`^${anchored ? '' : '(?:.*/)?'}${body}$`), dirOnly, negated });
  }
  return rules;
}

/** A glob as the source of a regular expression: `*` and `?` stay within one folder, `**` crosses them. */
export function globSource(glob: string, braces = false): string | undefined {
  let re = '';
  let open = 0;
  for (let i = 0; i < glob.length; i++) {
    const c = glob[i]!;
    if (c === '\\' && i + 1 < glob.length) re += escape(glob[++i]!);
    else if (c === '*') {
      let n = 1;
      while (glob[i + 1] === '*') {
        i++;
        n++;
      }
      const whole = n > 1 && (i + 1 - n === 0 || glob[i - n] === '/');
      if (whole && glob[i + 1] === '/') {
        re += '(?:.*/)?';
        i++;
      } else re += n > 1 ? '.*' : '[^/]*';
    } else if (c === '?') re += '[^/]';
    else if (c === '[') {
      const end = glob.indexOf(']', i + (glob[i + 1] === ']' || glob[i + 2] === ']' ? 3 : 1));
      if (end < 0) {
        re += '\\[';
        continue;
      }
      const set = glob.slice(i + 1, end).replace(/^!/, '^').replace(/\\/g, '\\\\').replace(/(?!^)\[/g, '\\[');
      re += `[${set}]`;
      i = end;
    } else if (braces && c === '{' && glob.indexOf('}', i) > 0) {
      re += '(?:';
      open++;
    } else if (open && c === '}') {
      re += ')';
      open--;
    } else if (open && c === ',') re += '|';
    else re += escape(c);
  }
  if (open) return undefined;
  try {
    new RegExp(re);
    return re;
  } catch {
    return undefined;
  }
}

const escape = (c: string): string => c.replace(/[.+^${}()|[\]\\*?/-]/g, '\\$&');

export function readIgnore(dir: string): IgnoreFile | undefined {
  const path = join(dir, '.gitignore');
  try {
    const st = lstatSync(path);
    if (!st.isFile() || st.size > 500_000) return undefined;
    const rules = parseIgnore(readSafely(join(realpathSync(dir), '.gitignore')).toString('utf8'));
    return rules.length ? { dir, rules } : undefined;
  } catch {
    return undefined;
  }
}

/** Is this file or folder left out by one of the files, the ones of deeper folders last? */
export function isIgnored(files: IgnoreFile[], path: string, isDir: boolean): boolean {
  let ignored = false;
  for (const f of files) {
    const rel = relative(f.dir, path).split(sep).join('/');
    for (const r of f.rules) if ((isDir || !r.dirOnly) && r.negated === ignored && r.re.test(rel)) ignored = !r.negated;
  }
  return ignored;
}
