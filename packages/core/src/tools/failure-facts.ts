/**
 * What may still be said about a failed tool call when its error text is withheld (see ToolExecutor).
 * The model needs to know what kind of failure it was, so that it can react. Only numbers and codes from a
 * fixed list are used: nothing here can carry a text that a web page, server or program wrote.
 */
import { constants } from 'node:os';

const ERROR_CODES = new Set([
  ...Object.keys(constants.errno),
  // Mercury's own URL checks (security/ssrf.ts).
  'invalid_url', 'ssrf_blocked',
  // DNS, TLS and fetch (undici) codes that are not in the errno table.
  'ENOTFOUND', 'EAI_AGAIN', 'ERR_INVALID_URL', 'ERR_TLS_CERT_ALTNAME_INVALID',
  'CERT_HAS_EXPIRED', 'DEPTH_ZERO_SELF_SIGNED_CERT', 'SELF_SIGNED_CERT_IN_CHAIN', 'UNABLE_TO_VERIFY_LEAF_SIGNATURE',
  'UND_ERR_CONNECT_TIMEOUT', 'UND_ERR_HEADERS_TIMEOUT', 'UND_ERR_BODY_TIMEOUT', 'UND_ERR_SOCKET',
]);

const field = (v: unknown, key: string): unknown => (v && typeof v === 'object' ? (v as Record<string, unknown>)[key] : undefined);
const isInt = (v: unknown, min: number, max: number): v is number => Number.isInteger(v) && (v as number) >= min && (v as number) <= max;

/** Facts from the result's `data` (HTTP status, exit code) and the thrown error (its code); '' when there are none. */
export function failureFacts(data: unknown, thrown?: unknown): string {
  const facts: string[] = [];
  const status = field(data, 'status');
  if (isInt(status, 100, 599)) facts.push(`HTTP status ${status}`);
  const exitCode = field(data, 'exitCode');
  if (isInt(exitCode, -0x80000000, 0xffffffff)) facts.push(`exit code ${exitCode}`);
  for (const code of [field(thrown, 'code'), field(field(thrown, 'cause'), 'code')]) {
    if (typeof code === 'string' ? ERROR_CODES.has(code) : isInt(code, -99_999, 99_999)) {
      facts.push(`error code ${code}`);
      break;
    }
  }
  return facts.join(', ');
}
