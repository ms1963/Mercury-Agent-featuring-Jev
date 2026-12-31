/**
 * Dictation that works every time (v6.7.0): the recorder (packages/server/public/js/recorder.js), the choice between
 * recording and the browser's speech recognition, and a recogniser that stops answering, as on iOS 27.
 * Microphone, recorder and level are stand-ins; tests with real browsers are described in docs/CHANGELOG_DETAILS.md.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
// @ts-expect-error — plain ES modules (not typed packages), imported by relative path.
import { createPauseDetector, createRecorder } from '../packages/server/public/js/recorder.js';
// @ts-expect-error — see above.
import { createRecognitionListener, isAppleTouch, listenErrorKey, listenPath, recognitionNeedsServer } from '../packages/server/public/js/voice.js';

const IPAD_CHROME = 'Mozilla/5.0 (iPad; CPU OS 27_3_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) CriOS/159.0.8154.57 Mobile/15E148 Safari/604.1';
const MAC_SAFARI = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/27.2 Safari/605.1.15';

beforeEach(() => { vi.useFakeTimers(); });
afterEach(() => { vi.useRealTimers(); });

describe('who writes down what was said', () => {
  const all = { canRecord: true, own: false, canRecognise: true, broken: false, appleTouch: false };

  it('knows an iPhone or iPad, also one that says it is a Mac', () => {
    expect(isAppleTouch({ userAgent: IPAD_CHROME, maxTouchPoints: 5 })).toBe(true);
    expect(isAppleTouch({ userAgent: MAC_SAFARI, maxTouchPoints: 5 })).toBe(true);
    expect(isAppleTouch({ userAgent: MAC_SAFARI, maxTouchPoints: 0 })).toBe(false);
    expect(isAppleTouch(undefined)).toBe(false);
  });

  it('records on an iPhone or iPad, and leaves the other browsers as they were', () => {
    expect(listenPath({ ...all, wish: 'auto', appleTouch: true })).toBe('record');
    expect(listenPath({ ...all, wish: 'auto' })).toBe('recognise');
    expect(listenPath({ ...all, wish: 'auto', own: true })).toBe('record');
    expect(listenPath({ ...all, wish: 'auto', broken: true })).toBe('record');
    expect(listenPath({ ...all, wish: 'auto', canRecognise: false })).toBe('record');
  });

  it('uses the browser on an iPhone or iPad when nothing else is there or when it was chosen', () => {
    expect(listenPath({ ...all, wish: 'auto', appleTouch: true, canRecord: false })).toBe('recognise');
    expect(listenPath({ ...all, wish: 'browser', appleTouch: true, broken: true })).toBe('recognise');
  });

  it("never replaces Mercury's own voice by the service of the browser", () => {
    expect(listenPath({ ...all, wish: 'local', canRecord: false })).toBe('missing');
    expect(listenPath({ ...all, wish: 'local', own: true })).toBe('record');
    expect(listenPath({ ...all, wish: 'auto', canRecord: false, canRecognise: false })).toBe('none');
  });
});

describe('createPauseDetector', () => {
  /** Feeds a level every 100 ms and returns the first verdict with its time. */
  const run = (levels: (ms: number) => number, until = 60_000) => {
    const d = createPauseDetector();
    for (let ms = 0; ms < until; ms += 100) {
      const verdict = d.feed(levels(ms), ms);
      if (verdict) return `${verdict} ${ms}`;
    }
    return 'none';
  };
  /** Words of 400 ms with short gaps. */
  const words = (ms: number, room = 0.002) => (ms % 500 < 400 ? 0.08 : room);

  it('ends two seconds after the last word', () => {
    expect(run((ms) => (ms < 1000 ? 0.002 : ms < 5000 ? words(ms) : 0.002))).toBe('pause 6900');
  });

  it('does not end while the user speaks, thinks for a moment or talks for long', () => {
    expect(run((ms) => (ms > 3000 && ms < 4500 ? 0.002 : words(ms)))).toBe('none');
  });

  it('works when the user speaks at once and in a noisy room', () => {
    expect(run((ms) => (ms < 4000 ? words(ms, 0.02) : 0.02))).toMatch(/^pause/);
  });

  it('says that nobody spoke, and tells a dead microphone from a quiet room', () => {
    expect(run(() => 0.002)).toBe('empty 15000');
    expect(run(() => 0)).toBe('mute 3000');
    expect(run((ms) => (ms === 3000 ? 0.09 : 0.002))).toBe('empty 15000'); // one click of the mouse
  });
});

/** A browser with a microphone that gives `level(ms since it was opened, how many times it was opened)`. */
function fakeBrowser(level: (ms: number, nth: number) => number, over: Record<string, unknown> = {}) {
  const seen = { opened: 0, closed: 0, meters: 0 };
  let openedAt = 0;
  class Recorder {
    state = 'inactive';
    mimeType = 'audio/mp4';
    ondataavailable?: (e: unknown) => void;
    onstop?: () => void;
    start() { this.state = 'recording'; }
    stop() {
      this.state = 'inactive';
      setTimeout(() => { this.ondataavailable?.({ data: new Blob([`sound ${seen.opened}`]) }); this.onstop?.(); }, 20);
    }
  }
  const win = {
    navigator: { mediaDevices: { getUserMedia: async () => {
      seen.opened++;
      openedAt = Date.now();
      return { getTracks: () => [{ stop: () => { seen.closed++; } }] };
    } } },
    MediaRecorder: Recorder,
    AudioContext: class {
      state = 'running';
      constructor() { seen.meters++; }
      createAnalyser() { return { fftSize: 0, getFloatTimeDomainData: (a: Float32Array) => a.fill(level(Date.now() - openedAt, seen.opened)) }; }
      createMediaStreamSource() { return { connect: () => undefined }; }
      async resume() { /* runs */ }
      async close() { seen.meters--; }
    },
    OfflineAudioContext: class {
      async decodeAudioData() { return { getChannelData: () => new Float32Array([level(500, seen.opened)]) }; }
    },
    ...over,
  };
  return { win, seen };
}

const speech = (ms: number) => (ms > 300 && ms < 2300 ? 0.08 : 0.002);

describe('createRecorder', () => {
  it('records ten times in a row without a second click, and closes the microphone each time', async () => {
    const { win, seen } = fakeBrowser(speech);
    for (let n = 1; n <= 10; n++) {
      const opened: Array<boolean | null> = [];
      const levels: number[] = [];
      const done = createRecorder({ win }).record({ onOpen: (auto: boolean | null) => opened.push(auto), onLevel: (l: number) => levels.push(l) });
      await vi.advanceTimersByTimeAsync(6000);
      const r = await done;
      expect(await r.blob.text()).toBe(`sound ${n}`);
      expect(opened).toEqual([null, true]);
      expect(Math.max(...levels)).toBeGreaterThan(0.5);
      expect(levels.at(-1)).toBe(0);
    }
    expect(seen).toEqual({ opened: 10, closed: 10, meters: 0 });
  });

  it('a second click ends it at once', async () => {
    const { win } = fakeBrowser(() => 0.08);
    const recorder = createRecorder({ win });
    const done = recorder.record();
    await vi.advanceTimersByTimeAsync(1000);
    recorder.stop();
    await vi.advanceTimersByTimeAsync(100);
    expect((await done).blob.size).toBeGreaterThan(0);
  });

  it('a second click also ends the wait for the permission, and a late answer closes the microphone again', async () => {
    const closed = vi.fn();
    let allow!: (s: unknown) => void;
    const { win } = fakeBrowser(speech, { navigator: { mediaDevices: { getUserMedia: () => new Promise((r) => { allow = r; }) } } });
    const recorder = createRecorder({ win });
    const done = recorder.record();
    await vi.advanceTimersByTimeAsync(5000);
    recorder.stop();
    expect(await done).toEqual({});
    allow({ getTracks: () => [{ stop: closed }] });
    await vi.advanceTimersByTimeAsync(0);
    expect(closed).toHaveBeenCalledTimes(1);
  });

  it('opens the microphone once more when it gives no sound at all', async () => {
    const { win, seen } = fakeBrowser((ms, nth) => (nth === 1 ? 0 : speech(ms)));
    const done = createRecorder({ win }).record();
    await vi.advanceTimersByTimeAsync(12_000);
    expect(await (await done).blob.text()).toBe('sound 2');
    expect(seen).toEqual({ opened: 2, closed: 2, meters: 0 });
  });

  it('says so when the microphone stays silent, and when nobody speaks', async () => {
    const dead = createRecorder({ win: fakeBrowser(() => 0).win }).record();
    await vi.advanceTimersByTimeAsync(12_000);
    expect(await dead).toEqual({ problem: 'mute' });
    expect(listenErrorKey('mute')).toBe('voice.errMute');
    const quiet = createRecorder({ win: fakeBrowser(() => 0.002).win }).record();
    await vi.advanceTimersByTimeAsync(20_000);
    expect(await quiet).toEqual({ problem: 'no-speech' });
  });

  it('sends nothing after a click in silence, because a speech model makes up words for it', async () => {
    const recorder = createRecorder({ win: fakeBrowser(() => 0.002).win });
    const done = recorder.record();
    await vi.advanceTimersByTimeAsync(4000);
    recorder.stop();
    await vi.advanceTimersByTimeAsync(100);
    expect(await done).toEqual({ problem: 'no-speech' });
  });

  it('works without a level: then only the second click ends the recording', async () => {
    const { win } = fakeBrowser(speech, { AudioContext: undefined });
    const opened: Array<boolean | null> = [];
    const recorder = createRecorder({ win });
    const done = recorder.record({ onOpen: (auto: boolean | null) => opened.push(auto) });
    await vi.advanceTimersByTimeAsync(30_000);
    expect(opened).toEqual([null, false]);
    recorder.stop();
    await vi.advanceTimersByTimeAsync(100);
    expect((await done).blob.size).toBeGreaterThan(0);
  });

  it('does not wait for a recorder that never says it has stopped', async () => {
    const { win } = fakeBrowser(speech);
    win.MediaRecorder.prototype.stop = function () { (this as { state: string }).state = 'inactive'; };
    const done = createRecorder({ win }).record();
    await vi.advanceTimersByTimeAsync(20_000);
    expect(await done).toHaveProperty('problem');
  });

  it('names the reason when the microphone is not allowed or the page is not secure', async () => {
    const no = fakeBrowser(speech, { navigator: { mediaDevices: { getUserMedia: () => Promise.reject(Object.assign(new Error('no'), { name: 'NotAllowedError' })) } } });
    expect(await createRecorder({ win: no.win }).record()).toEqual({ problem: 'NotAllowedError' });
    expect(await createRecorder({ win: { navigator: {} } }).record()).toEqual({ problem: 'insecure' });
  });

  // Last: it switches the level off for the rest of this page.
  it('believes the recording more than the level', async () => {
    const { win } = fakeBrowser(() => 0, { OfflineAudioContext: class { async decodeAudioData() { return { getChannelData: () => new Float32Array([0.4]) }; } } });
    const first = createRecorder({ win }).record();
    await vi.advanceTimersByTimeAsync(4000);
    expect(await (await first).blob.text()).toBe('sound 1');
    const recorder = createRecorder({ win });
    const second = recorder.record();
    await vi.advanceTimersByTimeAsync(10_000);
    recorder.stop();
    await vi.advanceTimersByTimeAsync(100);
    expect(await (await second).blob.text()).toBe('sound 2');
  });
});

describe('a speech recognition that stops answering', () => {
  /** Works the first time; from the second time on it says it listens and nothing else happens, as on iOS 27. */
  class OnceOnly {
    static n = 0;
    static hangs = false;
    nth = ++OnceOnly.n;
    onaudiostart?: () => void;
    onspeechstart?: () => void;
    onresult?: (e: unknown) => void;
    onerror?: (e: unknown) => void;
    onend?: () => void;
    start() {
      setTimeout(() => this.onaudiostart?.(), 100);
      if (this.nth > 1) return;
      setTimeout(() => this.onspeechstart?.(), 1000);
      setTimeout(() => { this.onresult?.({ results: [Object.assign([{ transcript: 'hello' }], { isFinal: true })] }); this.onend?.(); }, 12_000);
    }
    stop() { this.abort(); }
    abort() { if (!OnceOnly.hangs) { this.onerror?.({ error: 'aborted' }); this.onend?.(); } }
  }
  const listen = () => {
    const log: string[] = [];
    const l = createRecognitionListener({
      win: { webkitSpeechRecognition: OnceOnly } as never,
      onState: (s: string) => log.push(s), onFinal: (t: string) => log.push(t), onError: (c: string) => log.push(`error ${c}`),
    });
    return { l, log };
  };
  beforeEach(() => { OnceOnly.n = 0; OnceOnly.hangs = false; });

  it('is noticed after nine seconds, and Mercury can record instead', async () => {
    const first = listen();
    first.l.start();
    await vi.advanceTimersByTimeAsync(13_000);
    expect(first.log).toEqual(['listening', 'hello', 'idle']);
    const second = listen();
    second.l.start();
    await vi.advanceTimersByTimeAsync(9200);
    expect(second.log).toEqual(['listening', 'error deaf', 'error aborted', 'idle']);
    expect(second.l.active).toBe(false);
    expect(recognitionNeedsServer('deaf')).toBe(true);
    expect(listenErrorKey('deaf')).toBe('voice.errDeaf');
  });

  it('is let go when it does not even end, and a click ends it too', async () => {
    OnceOnly.n = 1;
    OnceOnly.hangs = true;
    const { l, log } = listen();
    l.start();
    await vi.advanceTimersByTimeAsync(3000);
    l.stop();
    expect(l.active).toBe(true);
    await vi.advanceTimersByTimeAsync(2100);
    expect(l.active).toBe(false);
    expect(log).toEqual(['listening', 'idle']);
  });

  it('does not wait forever for the permission, and does not count that time as silence', async () => {
    class Asks { start() { /* the question of the browser is open */ } abort() { /* nothing */ } stop() { /* nothing */ } }
    const log: string[] = [];
    const l = createRecognitionListener({ win: { SpeechRecognition: Asks } as never, onState: (s: string) => log.push(s), onError: (c: string) => log.push(c) });
    l.start();
    await vi.advanceTimersByTimeAsync(60_000);
    expect(log).toEqual(['listening']);
    l.stop();
    await vi.advanceTimersByTimeAsync(2100);
    expect(log).toEqual(['listening', 'idle']);
  });

  it('a browser that refuses to start does not leave the microphone on', () => {
    class Refuses { start() { throw Object.assign(new Error('x'), { name: 'InvalidStateError' }); } }
    const log: string[] = [];
    const l = createRecognitionListener({ win: { SpeechRecognition: Refuses } as never, onState: (s: string) => log.push(s), onError: (c: string) => log.push(c) });
    l.start();
    expect(log).toEqual(['listening', 'InvalidStateError', 'idle']);
    expect(l.active).toBe(false);
  });
});
