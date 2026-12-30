/**
 * Records what the user says and notices by itself when they have finished (v6.7.0).
 *
 * The microphone is opened for each recording and closed after it. It is never kept open in between, so the
 * device shows its microphone light only while Mercury listens. Nothing in here can wait forever: a second
 * click ends every step, also the browser's question for permission.
 */

/** Below this level (0 to 1) nobody is speaking; a quiet room is around 0.002, speech above 0.02. */
const QUIET = 0.008;

/**
 * Decides from the level of the sound when a recording is over. Feed it regularly with the level and the time
 * in milliseconds; it answers null (go on), 'pause' (the user has finished), 'empty' (nobody spoke) or
 * 'mute' (not even noise: the microphone gives no sound at all).
 */
export function createPauseDetector({ pauseMs = 2000, emptyMs = 15_000, muteMs = 3000 } = {}) {
  let start = null;
  let floor = QUIET / 3; // the noise of the room
  let loudSince = null;
  let quietSince = null;
  let sound = false;
  let heard = false;
  return {
    get heard() { return heard; },
    /** Was there any sound, at least noise? */
    get sound() { return sound; },
    feed(level, now) {
      start ??= now;
      if (level > 0) sound = true;
      if (!sound) return now - start >= muteMs ? 'mute' : null;
      // The gaps between words show the noise of the room. It follows a fan or a street slowly.
      floor = level < floor ? level : floor + (level - floor) * 0.02;
      if (level > Math.max(QUIET, floor * 3)) {
        quietSince = null;
        loudSince ??= now;
        if (now - loudSince >= 100) heard = true; // a click of the mouse is shorter
        return null;
      }
      loudSince = null;
      quietSince ??= now;
      if (heard) return now - quietSince >= pauseMs ? 'pause' : null;
      return now - start >= emptyMs ? 'empty' : null;
    },
  };
}

/** Can this page record? Browsers allow it only over HTTPS and on localhost. */
export function canOpenMicrophone(win = globalThis) {
  return !!win.navigator?.mediaDevices?.getUserMedia && typeof win.MediaRecorder !== 'undefined';
}

/** Loudest sample of a recording (0 to 1), 0 for an empty one, null when this browser cannot read it. */
export async function peakOf(recording, win = globalThis) {
  if (!recording?.size) return 0;
  const Offline = win.OfflineAudioContext || win.webkitOfflineAudioContext;
  if (!Offline) return null;
  try {
    const samples = (await new Offline(1, 1, 44100).decodeAudioData(await recording.arrayBuffer())).getChannelData(0);
    let peak = 0;
    for (const s of samples) peak = Math.max(peak, Math.abs(s));
    return peak;
  } catch {
    return null;
  }
}

/** This browser shows no level although it records: from then on only the second click ends a recording. */
let blind = false;

/** Reads the level of a stream; `read()` is null when this browser does not let us listen in. */
function createMeter(stream, win) {
  const Context = win.AudioContext || win.webkitAudioContext;
  if (!Context || blind) return { read: () => null, close() {} };
  try {
    const context = new Context();
    const meter = context.createAnalyser();
    meter.fftSize = 4096;
    context.createMediaStreamSource(stream).connect(meter);
    Promise.resolve(context.resume?.()).catch(() => {});
    const samples = new Float32Array(meter.fftSize);
    return {
      read() {
        if (context.state !== 'running') return null;
        meter.getFloatTimeDomainData(samples);
        let sum = 0;
        for (const s of samples) sum += s * s;
        return Math.sqrt(sum / samples.length);
      },
      close() { Promise.resolve(context.close?.()).catch(() => {}); },
    };
  } catch {
    return { read: () => null, close() {} };
  }
}

/**
 * One recorder per click. `record({ onOpen, onLevel })` opens the microphone and resolves to
 * `{ blob }`, or `{ problem }` with a code for listenErrorKey(), or `{}` when the user ended it before it began.
 * `onOpen(auto)` says that it is recording, and whether a pause ends it (null: not known yet).
 */
export function createRecorder({ win = globalThis, maxMs = 5 * 60_000, tickMs = 100, detector = {} } = {}) {
  let wanted = true;
  let end = null; // ends what is running now

  const open = () => new Promise((resolve, reject) => {
    end = () => resolve(null);
    win.navigator.mediaDevices.getUserMedia({ audio: true }).then((stream) => {
      if (wanted) resolve(stream);
      else stream.getTracks().forEach((track) => track.stop()); // the answer came after the second click
    }, reject);
  });

  const once = (stream, { onOpen, onLevel }) => new Promise((resolve, reject) => {
    const rec = new win.MediaRecorder(stream);
    const chunks = [];
    const meter = createMeter(stream, win);
    const pause = createPauseDetector(detector);
    const started = Date.now();
    let why = 'end'; // the browser took the microphone away, for example for a call
    let last = null;
    let loudest = 0;
    let auto = null;
    const done = () => {
      clearInterval(tick);
      clearTimeout(last);
      meter.close();
      onLevel?.(0);
      resolve({ blob: new Blob(chunks, { type: rec.mimeType || 'audio/webm' }), why, measured: auto === true, heard: pause.heard, loudest });
    };
    const stop = (reason) => {
      if (last) return;
      why = reason;
      last = setTimeout(done, 3000); // a recorder that never says it has stopped
      if (rec.state !== 'inactive') rec.stop();
    };
    const tick = setInterval(() => {
      const now = Date.now();
      if (now - started >= maxMs) return stop('limit');
      const level = meter.read();
      if (auto === null && (level !== null || now - started > 1000)) {
        auto = level !== null;
        onOpen?.(auto);
      }
      if (level === null) return;
      loudest = Math.max(loudest, level);
      onLevel?.(Math.min(1, Math.sqrt(level) * 2.2));
      const verdict = pause.feed(level, now);
      if (verdict) stop(verdict);
    }, tickMs);
    rec.ondataavailable = (e) => { if (e.data?.size) chunks.push(e.data); };
    rec.onstop = done;
    rec.onerror = () => stop('end');
    end = () => stop('click');
    try { rec.start(); onOpen?.(null); } catch (err) { clearInterval(tick); meter.close(); reject(err); }
  });

  return {
    /** The second click: write down what was said so far. */
    stop() { wanted = false; end?.(); },
    async record(on = {}) {
      if (!canOpenMicrophone(win)) return { problem: 'insecure' };
      for (let attempt = 1; ; attempt++) {
        let stream;
        let r;
        try {
          stream = await open();
          if (!stream) return {};
          r = await once(stream, on);
        } catch (err) {
          return { problem: String(err?.name ?? 'recording') };
        } finally {
          stream?.getTracks().forEach((track) => track.stop());
        }
        if (r.why === 'empty') return { problem: 'no-speech' };
        // Only the level says that there was no sound; the recording itself decides.
        const mute = r.measured && r.loudest === 0;
        const peak = mute || !r.blob.size ? await peakOf(r.blob, win) : null;
        if (peak === null || peak > 0) {
          if (mute) blind = true;
          // A click after silence: a speech model would make up words for it.
          return r.measured && !mute && !r.heard && r.loudest < QUIET / 2 ? { problem: 'no-speech' } : { blob: r.blob };
        }
        // Dead silence: open the microphone once more, then say so.
        if (!wanted || attempt > 1) return { problem: r.measured ? 'mute' : 'no-speech' };
      }
    },
  };
}
