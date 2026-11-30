/**
 * Live agentic-status feedback (GAPS §2v).
 *
 * Covers the dependency-free status layer shared by the CLI and Web UI:
 *  - the core `attachAgentStatus` tracker: it derives one `agent.status` per real transition from
 *    the events ALREADY on the bus (run.start, llm.*, tool.*, approval.*, run.end/error), with a
 *    correct phase sequence (incl. a tool call and awaiting-user-input) and measured elapsed times;
 *  - the traffic-light mapping (busy→red, needs-input→yellow, finished/ready→green);
 *  - the CLI pure formatters (status line string, non-TTY fallback, NO_COLOR → no ANSI);
 *  - the Web UI pure helpers (phase→light, elapsed formatting, status line text).
 *
 * Deterministic & offline: a clock is injected everywhere, so there are no timer races.
 */
import { describe, expect, it } from 'vitest';
import {
  EventBus,
  attachAgentStatus,
  trafficLight,
  trafficLightLabel,
  friendlyToolMessage,
  describeToolArgs,
  type AgentStatus,
} from '@mercury/core';
import {
  SPINNER_FRAMES,
  spinnerFrame,
  formatElapsed,
  statusLineText,
  plainStatusLine,
  renderStatusLine,
  trafficLightChip,
  trafficLightWord,
  shouldReleaseLine,
  createStatusRenderer,
} from '@mercury/cli';
import {
  trafficLightState,
  trafficLightLabelKey,
  statusPhaseKey,
  formatElapsed as webFormatElapsed,
  statusLineText as webStatusLineText,
  isTerminalPhase,
} from '../packages/server/public/js/chat-helpers.js';

/** A controllable clock: advance() moves the virtual time used by the tracker. */
function fakeClock(start = 1_000) {
  let t = start;
  return { now: () => t, advance: (ms: number) => (t += ms) };
}

/** Collect every agent.status emitted on a bus into a flat array of its payloads. */
function collectStatuses(bus: EventBus): AgentStatus[] {
  const out: AgentStatus[] = [];
  bus.on('agent.status', (e) => out.push(e.data as unknown as AgentStatus));
  return out;
}

describe('core: attachAgentStatus tracker', () => {
  it('emits a status per transition across a full turn with a tool call', () => {
    const bus = new EventBus();
    const clock = fakeClock();
    const off = attachAgentStatus(bus, { now: clock.now });
    const statuses = collectStatuses(bus);
    const runId = 'run-1';

    bus.emit({ type: 'run.start', runId, data: {} });
    clock.advance(500);
    bus.emit({ type: 'tool.call', runId, data: { name: 'read_file', args: JSON.stringify({ path: 'src/a.ts' }) } });
    clock.advance(1200);
    bus.emit({ type: 'tool.result', runId, data: { name: 'read_file', ok: true } });
    clock.advance(300);
    bus.emit({ type: 'llm.delta', runId, data: { text: 'Hi' } });
    clock.advance(200);
    bus.emit({ type: 'run.end', runId, data: { status: 'completed' } });
    off();

    const phases = statuses.map((s) => s.phase);
    expect(phases).toEqual(['thinking', 'calling-tool', 'thinking', 'streaming-response', 'done']);
    // The tool-call status names the tool and (for read_file) describes its argument.
    expect(statuses[1].tool).toBe('read_file');
    expect(statuses[1].message).toMatch(/read|a\.ts/i);
    // tool.result folds a short result summary with a measured duration into the next status.
    expect(statuses[2].result).toMatch(/read_file ok/);
    expect(statuses[2].result).toMatch(/1\.2s/);
    // Elapsed is measured from turn start with the injected clock (0 → 500 → 1700 → 2000 → 2200).
    expect(statuses.map((s) => s.elapsedMs)).toEqual([0, 500, 1700, 2000, 2200]);
    expect(statuses.every((s) => s.runId === runId)).toBe(true);
  });

  it('emits an awaiting-user-input status for an approval request (and resumes after)', () => {
    const bus = new EventBus();
    const clock = fakeClock();
    attachAgentStatus(bus, { now: clock.now });
    const statuses = collectStatuses(bus);
    const runId = 'run-2';

    bus.emit({ type: 'run.start', runId, data: {} });
    clock.advance(100);
    bus.emit({ type: 'approval.request', runId, data: { title: 'write file', id: 'ap-1' } });
    clock.advance(100);
    bus.emit({ type: 'approval.resolved', runId, data: { id: 'ap-1' } });

    const awaiting = statuses.find((s) => s.phase === 'awaiting-user-input');
    expect(awaiting).toBeDefined();
    expect(trafficLight(awaiting!.phase)).toBe('yellow');
    expect(awaiting!.message).toMatch(/approval/i);
    // After resolution the tracker returns to thinking.
    expect(statuses[statuses.length - 1].phase).toBe('thinking');
  });

  it('maps a run.error to an error status (green — finished, ready for a new instruction)', () => {
    const bus = new EventBus();
    attachAgentStatus(bus, { now: fakeClock().now });
    const statuses = collectStatuses(bus);
    bus.emit({ type: 'run.start', runId: 'r', data: {} });
    bus.emit({ type: 'run.error', runId: 'r', data: { error: 'boom' } });
    const last = statuses[statuses.length - 1];
    expect(last.phase).toBe('error');
    expect(last.message).toMatch(/boom/);
    expect(trafficLight(last.phase)).toBe('green');
  });

  it('ignores log events and never recurses on its own agent.status', () => {
    const bus = new EventBus();
    attachAgentStatus(bus, { now: fakeClock().now });
    const statuses = collectStatuses(bus);
    // A log event is high-noise and must not produce a status.
    bus.emit({ type: 'log', runId: 'r', data: { msg: 'hi' } });
    expect(statuses).toHaveLength(0);
    // One real transition must yield EXACTLY one derived status — proving the tracker does not
    // re-trigger on the `agent.status` it just emitted (which would recurse / inflate the count).
    bus.emit({ type: 'run.start', runId: 'r', data: {} });
    expect(statuses).toHaveLength(1);
    expect(statuses[0].phase).toBe('thinking');
  });

  it('derives an ETA only when a tool timeout is known', () => {
    const bus = new EventBus();
    attachAgentStatus(bus, { now: fakeClock().now, toolTimeouts: { slow_tool: 30_000 } });
    const statuses = collectStatuses(bus);
    bus.emit({ type: 'run.start', runId: 'r', data: {} });
    bus.emit({ type: 'tool.call', runId: 'r', data: { name: 'slow_tool', args: '{}' } });
    bus.emit({ type: 'tool.call', runId: 'r', data: { name: 'unknown_tool', args: '{}' } });
    const withEta = statuses.find((s) => s.tool === 'slow_tool');
    const noEta = statuses.find((s) => s.tool === 'unknown_tool');
    expect(withEta!.etaMs).toBe(30_000);
    expect(noEta!.etaMs).toBeUndefined();
  });
});

describe('core: traffic-light mapping', () => {
  it('maps busy → red, needs-input → yellow, finished/ready → green (all 9 phases)', () => {
    // RED = busy / actively processing.
    expect(trafficLight('thinking')).toBe('red');
    expect(trafficLight('streaming-response')).toBe('red');
    expect(trafficLight('calling-tool')).toBe('red');
    expect(trafficLight('waiting-for-tool')).toBe('red');
    // YELLOW = not done but needs user data/input.
    expect(trafficLight('awaiting-user-input')).toBe('yellow');
    // GREEN = all outstanding activities complete, ready for a new instruction.
    expect(trafficLight('idle')).toBe('green');
    expect(trafficLight('ready')).toBe('green');
    expect(trafficLight('done')).toBe('green');
    expect(trafficLight('error')).toBe('green');
  });

  it('labels the three lights meaningfully', () => {
    expect(trafficLightLabel('green')).toBe('Ready');
    expect(trafficLightLabel('yellow')).toBe('Waiting for you');
    expect(trafficLightLabel('red')).toBe('Busy');
  });

  it('friendlyToolMessage describes common tools; describeToolArgs extracts a representative arg', () => {
    expect(friendlyToolMessage('grep_search', JSON.stringify({ query: 'foo' }))).toMatch(/Searching files: foo/);
    expect(friendlyToolMessage('read_file', JSON.stringify({ path: 'a/b.ts' }))).toMatch(/Reading file: a\/b\.ts/);
    expect(friendlyToolMessage('edit_file', JSON.stringify({ path: 'x.ts' }))).toMatch(/Editing file/);
    expect(friendlyToolMessage('run_checks', '{}')).toBe('Running tests');
    expect(friendlyToolMessage('mystery', '{}')).toBe('Running mystery');
    expect(describeToolArgs('x', JSON.stringify({ path: 'p' }))).toBe('p');
    expect(describeToolArgs('x', 'not json')).toBe('');
    expect(describeToolArgs('x', JSON.stringify({ query: 'q'.repeat(100) })).length).toBeLessThanOrEqual(60);
  });
});

describe('cli: pure status formatters', () => {
  const sample: AgentStatus = { phase: 'thinking', message: 'Thinking…', elapsedMs: 3200, phaseMs: 3200 };

  it('formatElapsed renders seconds and minutes compactly', () => {
    expect(formatElapsed(0)).toBe('0.0s');
    expect(formatElapsed(3200)).toBe('3.2s');
    expect(formatElapsed(64_000)).toBe('1m04s');
    expect(formatElapsed(-50)).toBe('0.0s');
  });

  it('spinnerFrame cycles within the frame set', () => {
    expect(spinnerFrame(0)).toBe(SPINNER_FRAMES[0]);
    expect(spinnerFrame(SPINNER_FRAMES.length)).toBe(SPINNER_FRAMES[0]);
    expect(SPINNER_FRAMES).toContain(spinnerFrame(-1));
  });

  it('statusLineText is colour-free and includes the elapsed clock (+ eta when present)', () => {
    expect(statusLineText(sample)).toBe('Thinking… (3.2s)');
    // eslint-disable-next-line no-control-regex
    expect(statusLineText(sample)).not.toMatch(/\x1b\[/);
    expect(statusLineText({ ...sample, etaMs: 30_000 })).toMatch(/~30\.0s left/);
  });

  it('plainStatusLine (non-TTY fallback) prefixes a readable traffic-light word, no ANSI', () => {
    const line = plainStatusLine(sample);
    expect(line).toBe('[BUSY] Thinking… (3.2s)');
    // eslint-disable-next-line no-control-regex
    expect(line).not.toMatch(/\x1b\[/);
    expect(plainStatusLine({ ...sample, phase: 'awaiting-user-input' })).toMatch(/^\[WAITING\]/);
    expect(plainStatusLine({ ...sample, phase: 'ready' })).toMatch(/^\[READY\]/);
  });

  it('trafficLightChip / renderStatusLine emit ANSI only when colour is enabled', () => {
    expect(trafficLightChip('red', false)).toBe('● BUSY');
    // eslint-disable-next-line no-control-regex
    expect(trafficLightChip('red', true)).toMatch(/\x1b\[31m/);
    expect(trafficLightWord('green')).toBe('READY');
    // NO_COLOR path: no escape codes anywhere in the rendered line.
    const plain = renderStatusLine(sample, 0, false);
    // eslint-disable-next-line no-control-regex
    expect(plain).not.toMatch(/\x1b\[/);
    expect(plain).toContain('Thinking… (3.2s)');
    // eslint-disable-next-line no-control-regex
    expect(renderStatusLine(sample, 0, true)).toMatch(/\x1b\[/);
  });

  it('shouldReleaseLine frees the line for streaming / terminal / awaiting phases', () => {
    expect(shouldReleaseLine('streaming-response')).toBe(true);
    expect(shouldReleaseLine('done')).toBe(true);
    expect(shouldReleaseLine('error')).toBe(true);
    expect(shouldReleaseLine('awaiting-user-input')).toBe(true);
    expect(shouldReleaseLine('thinking')).toBe(false);
    expect(shouldReleaseLine('calling-tool')).toBe(false);
  });

  it('createStatusRenderer degrades to plain lines on a non-TTY sink', () => {
    const lines: string[] = [];
    const sink = { write: (s: string) => (lines.push(s), true), isTTY: false } as unknown as NodeJS.WritableStream;
    const clock = fakeClock();
    const r = createStatusRenderer({ stream: sink, isTTY: false, now: clock.now, plainThrottleMs: 0 });
    r.update({ phase: 'thinking', message: 'Thinking…', elapsedMs: 0, phaseMs: 0 });
    clock.advance(10);
    r.update({ phase: 'calling-tool', message: 'Running a tool…', elapsedMs: 10, phaseMs: 0 });
    r.stop();
    const joined = lines.join('');
    expect(joined).toMatch(/\[BUSY\] Thinking…/);
    expect(joined).toMatch(/Running a tool…/);
    // No ANSI cursor/colour sequences on a non-TTY sink.
    // eslint-disable-next-line no-control-regex
    expect(joined).not.toMatch(/\x1b\[\?25|\x1b\[2K/);
  });

  it('tears the TTY line down exactly once, so repeated stop() never clobbers streamed output (regression)', () => {
    // Regression for the CLI "answer cut off" bug: on a TTY the status line and the model's
    // streamed answer share the same physical row. stop() is invoked several times per turn
    // (first delta, streaming-response status event, after the await, in finally). Each extra
    // call used to re-emit CLEAR_LINE (\r\x1b[2K), wiping "Once " off the row → "upon a time",
    // and erasing a whole short answer ("What day is it?") before it could be seen.
    const chunks: string[] = [];
    const sink = { write: (s: string) => (chunks.push(s), true), isTTY: true } as unknown as NodeJS.WritableStream;
    const r = createStatusRenderer({ stream: sink, isTTY: true, noColor: false, now: fakeClock().now });
    r.update({ phase: 'thinking', message: 'Thinking…', elapsedMs: 0, phaseMs: 0 });
    const afterPaint = chunks.join('').split('\r\x1b[2K').length - 1; // one paint of the live line
    // The answer starts streaming — the CLI tears the line down, then stop() fires three more times.
    r.stop();
    r.stop();
    r.stop();
    r.stop();
    const afterStops = chunks.join('').split('\r\x1b[2K').length - 1;
    // Exactly ONE additional clear (the single teardown) is permitted after the paint.
    expect(afterStops - afterPaint).toBe(1);
  });

  it('never repaints or re-clears the status line once released (a late status/log cannot overwrite the answer)', () => {
    const chunks: string[] = [];
    const sink = { write: (s: string) => (chunks.push(s), true), isTTY: true } as unknown as NodeJS.WritableStream;
    const r = createStatusRenderer({ stream: sink, isTTY: true, noColor: false, now: fakeClock().now });
    r.update({ phase: 'thinking', message: 'Thinking…', elapsedMs: 0, phaseMs: 0 });
    r.stop(); // released so the answer can stream cleanly to stdout
    chunks.length = 0; // observe only what happens AFTER release
    r.update({ phase: 'thinking', message: 'late status', elapsedMs: 5, phaseMs: 5 });
    r.log('  ⚙ a_tool');
    const after = chunks.join('');
    // No clear sequence (would wipe streamed answer) and no repaint of the stale status text.
    // eslint-disable-next-line no-control-regex
    expect(after).not.toMatch(/\x1b\[2K/);
    expect(after).not.toContain('late status');
  });
});

describe('web ui: pure status helpers', () => {
  it('trafficLightState mirrors the core mapping exactly', () => {
    expect(trafficLightState('thinking')).toBe('red');
    expect(trafficLightState('streaming-response')).toBe('red');
    expect(trafficLightState('calling-tool')).toBe('red');
    expect(trafficLightState('waiting-for-tool')).toBe('red');
    expect(trafficLightState('awaiting-user-input')).toBe('yellow');
    expect(trafficLightState('idle')).toBe('green');
    expect(trafficLightState('ready')).toBe('green');
    expect(trafficLightState('done')).toBe('green');
    expect(trafficLightState('error')).toBe('green');
    // Agreement check against the core implementation for every phase.
    for (const p of ['idle', 'ready', 'thinking', 'calling-tool', 'waiting-for-tool', 'streaming-response', 'awaiting-user-input', 'done', 'error'] as const) {
      expect(trafficLightState(p)).toBe(trafficLight(p));
    }
  });

  it('builds the expected i18n keys', () => {
    expect(trafficLightLabelKey('green')).toBe('status.tl.ready');
    expect(trafficLightLabelKey('yellow')).toBe('status.tl.waiting');
    expect(trafficLightLabelKey('red')).toBe('status.tl.busy');
    expect(statusPhaseKey('thinking')).toBe('status.phase.thinking');
    expect(statusPhaseKey(undefined as unknown as string)).toBe('status.phase.idle');
  });

  it('formatElapsed matches the CLI formatter', () => {
    expect(webFormatElapsed(3200)).toBe('3.2s');
    expect(webFormatElapsed(64_000)).toBe('1m04s');
    expect(webFormatElapsed(3200)).toBe(formatElapsed(3200));
  });

  it('statusLineText uses the localized label and ticks the elapsed clock', () => {
    const s = { phase: 'thinking', message: 'raw', elapsedMs: 3200 };
    expect(webStatusLineText(s, 'Denke nach…')).toBe('Denke nach… (3.2s)');
    // Falls back to the status.message when no label is supplied.
    expect(webStatusLineText(s)).toBe('raw (3.2s)');
    expect(webStatusLineText({ ...s, etaMs: 30_000 }, 'x')).toMatch(/~30\.0s left/);
  });

  it('isTerminalPhase flags done/error only', () => {
    expect(isTerminalPhase('done')).toBe(true);
    expect(isTerminalPhase('error')).toBe(true);
    expect(isTerminalPhase('thinking')).toBe(false);
    expect(isTerminalPhase('awaiting-user-input')).toBe(false);
  });
});
