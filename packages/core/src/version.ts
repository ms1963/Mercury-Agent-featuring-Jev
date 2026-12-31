/** The number of the installed release, for everything that names it. */
import { readFileSync } from 'node:fs';

/**
 * The installed Mercury release, read once from this package's manifest (all packages carry the same
 * version). Use it wherever Mercury introduces itself to a partner (MCP, ACP); never type a number in.
 */
export const MERCURY_VERSION: string = (() => {
  try {
    return (JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')) as { version?: string }).version ?? '0.0.0';
  } catch {
    return '0.0.0';
  }
})();
