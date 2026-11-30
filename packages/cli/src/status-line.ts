/**
 * Live single-line agent-status feedback for the terminal.
 *
 * Replaces the old static "Working" with a continuously-updating line showing the current
 * action, a running elapsed timer, and a traffic-light signal. Dependency-free: ANSI escape
 * codes + Node built-ins only.
 *
 *  - TTY: an in-place spinner line (carriage-return + clear-to-EOL, cursor hidden while active)
 *    that pulses via spinner frames and re-renders on a timer so the elapsed clock ticks.
 *  - Non-TTY (pipe/file) or NO_COLOR: no ANSI, no cursor tricks; plain throttled status lines.
 *
 * All three states animate (the spinner pulses for whatever phase is live, in every colour).
 *
 * Traffic-light semantics (user-specified, literal):
 *   RED    = busy / actively processing (thinking / streaming / tool calls)
 *   YELLOW = not done but needs user data/input (paused mid-task: approval / ask_user)
 *   GREEN  = all outstanding activities complete, ready for a new instruction (idle / ready / done / error)
 */
import type { AgentStatus, AgentPhase, TrafficLight } from '@mercury/core';
import { trafficLight } from '@mercury/core';

/** Braille spinner frames (pure pulse; no progress is implied). */
export const SPINNER_FRAMES = ['⠋', '⠙', '⠹', '⠸', '⠼', '⠴', '⠦', '⠧', '⠇', '⠏'];

/** Pick a spinner frame for a monotonically increasing tick. */
export function spinnerFrame(tick: number): string {
  const i = ((tick % SPINNER_FRAMES.length) + SPINNER_FRAMES.length) % SPINNER_FRAMES.length;
  return SPINNER_FRAMES[i];
}

/** Format a millisecond duration as a compact human string, e.g. "3.2s" or "1m04s". */
export function formatElapsed(ms: number): string {
  const totalSec = Math.max(0, ms) / 1000;
  if (totalSec < 60) return `${totalSec.toFixed(1)}s`;
  const m = Math.floor(totalSec / 60);
  const s = Math.floor(totalSec % 60);
  return `${m}m${String(s).padStart(2, '0')}s`;
}

/** ANSI colour for a traffic-light state (foreground). */
const TL_ANSI: Record<TrafficLight, string> = { red: '\x1b[31m', green: '\x1b[32m', yellow: '\x1b[33m' };

/** A one-word label for a traffic-light state (meaningful without colour). */
export function trafficLightWord(light: TrafficLight): string {
  return light === 'green' ? 'READY' : light === 'yellow' ? 'WAITING' : 'BUSY';
}

/**
 * A coloured "● LABEL" chip for the traffic light. When `color` is false (NO_COLOR / non-TTY)
 * the dot is still printed with its word label so the state is conveyed without colour.
 */
export function trafficLightChip(light: TrafficLight, color: boolean): string {
  const text = `● ${trafficLightWord(light)}`;
  return color ? `${TL_ANSI[light]}${text}\x1b[0m` : text;
}

/** The core status text (no spinner, no colour): "<message> (<elapsed>)" plus optional eta/result. */
export function statusLineText(status: AgentStatus): string {
  const parts = [status.message, `(${formatElapsed(status.elapsedMs)})`];
  if (typeof status.etaMs === 'number') parts.push(`~${formatElapsed(status.etaMs)} left`);
  return parts.join(' ');
}

/**
 * The full in-place TTY status line: "<spinner> <chip>  <message> (<elapsed>)".
 * `tick` advances the spinner; `color` toggles ANSI (false for NO_COLOR).
 */
export function renderStatusLine(status: AgentStatus, tick: number, color: boolean): string {
  const light = trafficLight(status.phase);
  const chip = trafficLightChip(light, color);
  const spin = color ? `${TL_ANSI[light]}${spinnerFrame(tick)}\x1b[0m` : spinnerFrame(tick);
  return `${spin} ${chip}  ${statusLineText(status)}`;
}

/** A plain (non-TTY) status line — no ANSI, prefixed so it reads clearly in a log. */
export function plainStatusLine(status: AgentStatus): string {
  const light = trafficLight(status.phase);
  return `[${trafficLightWord(light)}] ${statusLineText(status)}`;
}

const HIDE_CURSOR = '\x1b[?25l';
const SHOW_CURSOR = '\x1b[?25h';
const CLEAR_LINE = '\r\x1b[2K';

export interface StatusRendererOptions {
  stream?: NodeJS.WritableStream & { isTTY?: boolean };
  isTTY?: boolean;
  noColor?: boolean;
  now?: () => number;
  /** Tick interval in ms for the TTY spinner / clock (default 120). */
  intervalMs?: number;
  /** Minimum gap between plain (non-TTY) lines in ms (default 1000). */
  plainThrottleMs?: number;
  /** setInterval/clearInterval injection for tests. */
  setIntervalFn?: (cb: () => void, ms: number) => ReturnType<typeof setInterval>;
  clearIntervalFn?: (h: ReturnType<typeof setInterval>) => void;
}

export interface StatusRenderer {
  /** Update with the latest status snapshot (starts the animation on first call). */
  update(status: AgentStatus): void;
  /** Print a line above the status area (e.g. a tool trace) without corrupting it. */
  log(line: string): void;
  /** Stop animating and clear the status line (leaves the cursor on a fresh line in non-TTY). */
  stop(): void;
  /** True once anything has been shown (so callers can decide whether cleanup is needed). */
  readonly active: boolean;
}

/**
 * Create a status renderer. Automatically degrades: with no TTY (or NO_COLOR for colour only)
 * it prints plain throttled lines instead of an animated in-place line.
 */
export function createStatusRenderer(opts: StatusRendererOptions = {}): StatusRenderer {
  const stream = opts.stream ?? process.stderr;
  const isTTY = opts.isTTY ?? Boolean((stream as { isTTY?: boolean }).isTTY);
  const noColor = opts.noColor ?? Boolean(process.env.NO_COLOR);
  const color = isTTY && !noColor;
  const now = opts.now ?? Date.now;
  const intervalMs = opts.intervalMs ?? 120;
  const plainThrottleMs = opts.plainThrottleMs ?? 1000;
  const setI = opts.setIntervalFn ?? ((cb, ms) => setInterval(cb, ms));
  const clearI = opts.clearIntervalFn ?? ((h) => clearInterval(h));

  let last: AgentStatus | undefined;
  let tick = 0;
  let timer: ReturnType<typeof setInterval> | undefined;
  let shown = false;
  // Once the line is released (torn down so the model's answer can stream to stdout), it must
  // NEVER be repainted or re-cleared again this turn. `stop()` is called several times per turn
  // (on the first delta, on the streaming-response status event, after the await, and in finally);
  // without this latch each extra call re-emitted `\r\x1b[2K`, wiping answer text already printed
  // on the shared terminal row — the "Once upon a time" → "upon a time" / invisible-short-answer bug.
  let released = false;
  let lastPlainAt = 0;
  let lastPlainText = '';

  const writeTTY = (): void => {
    if (!last) return;
    stream.write(`${CLEAR_LINE}${renderStatusLine(last, tick, color)}`);
    shown = true;
  };

  const startTimer = (): void => {
    if (timer || !isTTY) return;
    if (color) stream.write(HIDE_CURSOR);
    timer = setI(() => {
      tick += 1;
      writeTTY();
    }, intervalMs);
    if (typeof (timer as { unref?: () => void }).unref === 'function') (timer as { unref?: () => void }).unref!();
  };

  const stopTimer = (): void => {
    if (timer) {
      clearI(timer);
      timer = undefined;
    }
  };

  const clearTTYLine = (): void => {
    stream.write(CLEAR_LINE);
    if (color) stream.write(SHOW_CURSOR);
  };

  return {
    get active() {
      return shown;
    },
    update(status: AgentStatus): void {
      if (released) return; // the line is gone for good this turn — never repaint over the answer
      last = status;
      if (isTTY) {
        if (!timer) startTimer();
        writeTTY();
      } else {
        // Non-TTY: throttle so a pipe/log isn't flooded; always print a phase change.
        const line = plainStatusLine(status);
        const t = now();
        if (line !== lastPlainText && (t - lastPlainAt >= plainThrottleMs || status.phase !== last?.phase)) {
          stream.write(`${line}\n`);
          lastPlainAt = t;
          lastPlainText = line;
          shown = true;
        }
      }
    },
    log(line: string): void {
      // After release the status line no longer owns the current row, so we must NOT clear it
      // (that would wipe streamed answer text); just print the line on its own.
      if (released) {
        stream.write(`${line}\n`);
        return;
      }
      if (isTTY && shown) clearTTYLine();
      stream.write(`${line}\n`);
      if (isTTY && last && timer) writeTTY();
    },
    stop(): void {
      stopTimer();
      // Tear the live line down exactly once. Subsequent stop() calls are no-ops so they can't
      // re-emit the clear sequence and clobber output the model has already streamed to stdout.
      if (!released) {
        if (isTTY && shown) clearTTYLine();
        released = true;
      }
      last = undefined;
    },
  };
}

/** Phases on which the CLI should stop the live line so streamed stdout output stays clean. */
export function shouldReleaseLine(phase: AgentPhase): boolean {
  return phase === 'streaming-response' || phase === 'done' || phase === 'error' || phase === 'awaiting-user-input';
}
