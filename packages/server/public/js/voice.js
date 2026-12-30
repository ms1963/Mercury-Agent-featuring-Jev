/**
 * Hands-free voice helpers for the web chat UI.
 *
 * Reading aloud (v5.20.0): with "Automatic" the server's natural voice speaks whenever the server has
 * one (/api/voice/options), and the browser's own voices are the fallback; before, the browser always
 * spoke, with the first voice in its list, which on a Mac can be a joke voice such as "Albert".
 * The server's voice is a speech service, or Mercury's own voice (v5.21.0), which needs no provider at
 * all; "local" chooses that one, so that nothing is sent to an online service.
 * Listening: the browser's speech recognition first, a recording sent to /api/voice/transcribe when
 * the browser has none or its recognition service fails. Nothing here hard-fails: if neither path is
 * available, text chat keeps working.
 *
 * The pure helpers (speakableText, resolveSpeechLang, pickVoice, choose*Path) take all
 * their inputs as arguments / an injectable `win`, so they are unit-testable without a
 * real browser, microphone or speaker.
 */

// ---- pure helpers -----------------------------------------------------------

/**
 * Strip Markdown / HTML down to plain, speakable text. Intentionally simple — the goal
 * is "readable aloud", not perfect rendering. Removes code fences, inline code, emphasis
 * markers, link syntax (keeping the label), headings, list bullets, blockquotes and any
 * leftover HTML tags, then collapses whitespace.
 */
export function speakableText(src) {
  let s = String(src ?? '');
  // Fenced code blocks -> drop entirely (reading code aloud is noise).
  s = s.replace(/```[\s\S]*?```/g, ' ');
  // Inline code -> keep the content without backticks.
  s = s.replace(/`([^`]+)`/g, '$1');
  // Images ![alt](url) -> alt text.
  s = s.replace(/!\[([^\]]*)\]\([^)]*\)/g, '$1');
  // Links [label](url) -> label.
  s = s.replace(/\[([^\]]+)\]\((?:[^)]*)\)/g, '$1');
  // Bold / italic markers.
  s = s.replace(/\*\*([^*]+)\*\*/g, '$1').replace(/\*([^*]+)\*/g, '$1');
  s = s.replace(/__([^_]+)__/g, '$1').replace(/_([^_]+)_/g, '$1');
  // Headings, list bullets and blockquotes at line starts.
  s = s.replace(/^\s{0,3}#{1,6}\s+/gm, '');
  s = s.replace(/^\s*[-*+]\s+/gm, '');
  s = s.replace(/^\s*\d+\.\s+/gm, '');
  s = s.replace(/^\s*>\s?/gm, '');
  // Any leftover HTML tags.
  s = s.replace(/<[^>]+>/g, ' ');
  // Collapse whitespace.
  s = s.replace(/\s+/g, ' ').trim();
  return s;
}

/**
 * Map a UI locale (e.g. 'en', 'de', 'de-AT') to a BCP-47 speech language tag used by both
 * SpeechSynthesis and SpeechRecognition. German -> 'de-DE', everything else -> 'en-US'.
 */
export function resolveSpeechLang(locale) {
  const l = String(locale ?? '').toLowerCase();
  if (l === 'de' || l.startsWith('de-') || l.startsWith('de_')) return 'de-DE';
  return 'en-US';
}

const DE_WORDS = /\b(der|die|das|und|ist|nicht|ich|du|sie|wir|ein|eine|einen|mit|auf|für|von|zu|den|dem|es|im|auch|kann|wird|sind|oder|aber|wie|noch|bitte|gerne|hier)\b/gi;
const EN_WORDS = /\b(the|and|is|are|not|you|we|it|a|an|with|on|for|of|to|in|this|that|can|will|or|but|how|your|have|has|be|please|here|i)\b/gi;

/** German or English? Goes by common words; short or unclear text keeps the fallback (the UI language). */
export function detectSpeechLang(text, fallback) {
  const s = String(text ?? '').slice(0, 1500);
  const de = (s.match(DE_WORDS) ?? []).length + (s.match(/[äöüß]/gi) ?? []).length;
  const en = (s.match(EN_WORDS) ?? []).length;
  if (de >= 2 && de > en * 1.5) return 'de-DE';
  if (en >= 2 && en > de * 1.5) return 'en-US';
  return fallback;
}

// Joke and formant voices that macOS lists next to the real ones, and the Linux robot voice.
const JOKE_VOICES = /^(albert|bad news|bahh|bells|boing|bubbles|cellos|deranged|fred|good news|hysterical|jester|junior|kathy|organ|pipe organ|ralph|superstar|trinoids|whisper|wobble|zarvox|eddy|flo|grandma|grandpa|reed|rocko|sandy|shelley)\b/i;

/** How natural a browser voice probably sounds, judged by its name and identifier. */
export function voiceScore(voice, lang) {
  const name = String(voice?.name ?? '');
  const id = `${name} ${voice?.voiceURI ?? ''}`.toLowerCase();
  let score = 0;
  if (/natural|neural/.test(id)) score += 50;
  if (/siri/.test(id)) score += 45;
  if (/premium/.test(id)) score += 40;
  if (/enhanced|erweitert/.test(id)) score += 30;
  if (/^google/.test(id) || / online/.test(id)) score += 25;
  if (/^(samantha|ava|allison|zoe|evan|tom|daniel|karen|moira|serena|anna|petra|markus|viktor|helena)\b/.test(id)) score += 10;
  if (JOKE_VOICES.test(name) || /eloquence|speech\.synthesis\.voice\./.test(id)) score -= 100;
  if (/espeak|robosoft/.test(id)) score -= 60;
  if (String(voice?.lang ?? '').toLowerCase().replace('_', '-') === String(lang ?? '').toLowerCase()) score += 15;
  if (voice?.default) score += 5;
  return score;
}

const baseLang = (tag) => String(tag ?? '').toLowerCase().split(/[-_]/)[0];

/** The voices that speak this language, the most natural first. */
export function rankVoices(voices, lang) {
  return (Array.isArray(voices) ? voices : [])
    .filter((v) => baseLang(v.lang) === baseLang(lang))
    .map((v, i) => ({ v, i, score: voiceScore(v, lang) }))
    .sort((a, b) => b.score - a.score || a.i - b.i)
    .map((x) => x.v);
}

/**
 * Choose the SpeechSynthesisVoice for a BCP-47 lang tag: the user's choice when it speaks that
 * language, else the most natural voice of the language, else a voice flagged `default`, else the
 * first available, else null.
 */
export function pickVoice(voices, lang, preferred) {
  const list = Array.isArray(voices) ? voices : [];
  if (!list.length) return null;
  const ranked = rankVoices(list, lang);
  return (preferred && ranked.find((v) => v.name === preferred)) || ranked[0] || list.find((v) => v.default) || list[0];
}

/**
 * Cut text into pieces that end at a sentence (or a comma, or a space) and are at most `max` long;
 * the first one may be shorter, so that speaking starts sooner.
 */
export function splitForSpeech(text, max = 220, first = max) {
  const out = [];
  let rest = String(text ?? '').trim();
  while (rest) {
    const limit = out.length ? max : first;
    if (rest.length <= limit) { out.push(rest); break; }
    const part = rest.slice(0, limit + 1);
    const at = (re) => { let end = -1; for (const m of part.matchAll(re)) end = m.index + m[0].length; return end; };
    let cut = at(/[.!?…:;]["”“')\]]*\s/g);
    if (cut < limit * 0.3) cut = Math.max(cut, at(/,\s/g));
    if (cut < limit * 0.3) cut = Math.max(cut, at(/\s/g));
    if (cut <= 0) cut = limit;
    out.push(rest.slice(0, cut).trim());
    rest = rest.slice(cut).trim();
  }
  return out;
}

/** The browser's voices; right after a page load the list can still be empty, so wait a moment for it. */
export function loadVoices(win = globalThis, timeoutMs = 1000) {
  const synth = win?.speechSynthesis;
  const now = synth?.getVoices ? synth.getVoices() : [];
  if (now.length || !synth?.addEventListener) return Promise.resolve(now);
  return new Promise((resolve) => {
    const done = () => { clearTimeout(timer); synth.removeEventListener?.('voiceschanged', done); resolve(synth.getVoices()); };
    const timer = setTimeout(done, timeoutMs);
    synth.addEventListener('voiceschanged', done);
  });
}

const VOICE_KEYS = {
  engine: 'mercury.voice.engine', // auto | server | local | browser
  serverVoice: 'mercury.voice.server',
  localVoice: 'mercury.voice.local',
  browserVoice: 'mercury.voice.browser',
  rate: 'mercury.voice.rate',
  listen: 'mercury.voice.listen', // auto | server | local | browser
};

/** The user's voice choices, kept in this browser (storage is injectable for tests). */
export function createVoicePrefs(storage = typeof localStorage !== 'undefined' ? localStorage : null) {
  const get = (k) => storage?.getItem(VOICE_KEYS[k]) ?? '';
  const set = (k, v) => (v ? storage?.setItem(VOICE_KEYS[k], String(v)) : storage?.removeItem(VOICE_KEYS[k]));
  const path = (k) => (['server', 'local', 'browser'].includes(get(k)) ? get(k) : 'auto');
  return {
    get engine() { return path('engine'); }, set engine(v) { set('engine', v); },
    get listen() { return path('listen'); }, set listen(v) { set('listen', v); },
    get serverVoice() { return get('serverVoice'); }, set serverVoice(v) { set('serverVoice', v); },
    get localVoice() { return get('localVoice'); }, set localVoice(v) { set('localVoice', v); },
    get browserVoice() { return get('browserVoice'); }, set browserVoice(v) { set('browserVoice', v); },
    get rate() { const r = Number(get('rate')); return r >= 0.5 && r <= 2 ? r : 1; }, set rate(v) { set('rate', Number(v) === 1 ? '' : v); },
  };
}

/** Does Mercury's own voice do the speaking or listening: chosen, or the only one the server has? */
export function isLocalVoice(choice, capability) {
  return choice === 'local' || (choice !== 'browser' && capability?.provider === 'local');
}

/** Can the server do what was chosen? `kind` is 'tts' or 'stt', `server` the answer of /api/voice/options. */
export function serverCan(kind, choice, server) {
  return choice === 'local' ? !!server?.local?.installed : !!server?.[kind]?.ready;
}

/** Body for /api/voice/speak. */
export function speechRequest(text, prefs, server) {
  return isLocalVoice(prefs?.engine, server?.tts)
    ? { text, voice: prefs?.localVoice || undefined, provider: 'local' }
    : { text, voice: prefs?.serverVoice || undefined };
}

// ---- capability detection ---------------------------------------------------

export function supportsSpeechSynthesis(win = globalThis) {
  return !!(win && win.speechSynthesis && typeof win.SpeechSynthesisUtterance === 'function');
}

/** Return the SpeechRecognition constructor (standard or webkit-prefixed), or null. */
export function recognitionCtor(win = globalThis) {
  if (!win) return null;
  return win.SpeechRecognition || win.webkitSpeechRecognition || null;
}

export function supportsSpeechRecognition(win = globalThis) {
  return !!recognitionCtor(win);
}

/**
 * Decide which read-aloud path to use. 'browser' when speechSynthesis is present,
 * else 'server' when a server-TTS fallback was supplied, else 'none'.
 */
export function chooseSpeakPath(win = globalThis, hasServerFallback = true) {
  if (supportsSpeechSynthesis(win)) return 'browser';
  return hasServerFallback ? 'server' : 'none';
}

/**
 * Decide which speech-to-text path to use. 'browser' when the Web Speech recognition API
 * is present, else 'server' when a server-STT fallback was supplied, else 'none'.
 */
export function chooseListenPath(win = globalThis, hasServerFallback = true) {
  if (supportsSpeechRecognition(win)) return 'browser';
  return hasServerFallback ? 'server' : 'none';
}

// ---- speaker (text -> speech) ----------------------------------------------

/** A tenth of a second of silence; playing it during a click lets Safari play answers later on. */
function silence() {
  const b = new Uint8Array(44 + 800).fill(128);
  const d = new DataView(b.buffer);
  const tag = (at, txt) => [...txt].forEach((c, i) => d.setUint8(at + i, c.charCodeAt(0)));
  tag(0, 'RIFF'); d.setUint32(4, 836, true); tag(8, 'WAVEfmt '); d.setUint32(16, 16, true);
  d.setUint16(20, 1, true); d.setUint16(22, 1, true); d.setUint32(24, 8000, true); d.setUint32(28, 8000, true);
  d.setUint16(32, 1, true); d.setUint16(34, 8, true); tag(36, 'data'); d.setUint32(40, 800, true);
  return new Blob([b], { type: 'audio/wav' });
}

/**
 * Plays speech from the server through ONE audio element. `fetchSpeech(text)` returns the audio as a
 * Blob; `speak(text)` returns a clip with play(), pause() and an `onended`/`onerror` to set.
 */
export function createServerVoice({ fetchSpeech, prefs, win = globalThis }) {
  let el = null;
  let unlocked = false;
  const element = () => (el ??= new win.Audio());
  return {
    /** Call during a click or key press. */
    unlock() {
      if (unlocked || !win.Audio || (el && !el.paused)) return;
      unlocked = true;
      const a = element();
      a.src = win.URL.createObjectURL(silence());
      Promise.resolve(a.play()).catch(() => { unlocked = false; });
    },
    async speak(text) {
      const url = win.URL.createObjectURL(await fetchSpeech(text));
      const clip = {
        onended: null,
        onerror: null,
        play() {
          const a = element();
          a.onended = () => { win.URL.revokeObjectURL(url); clip.onended?.(); };
          a.onerror = () => { win.URL.revokeObjectURL(url); clip.onerror?.(new Error('audio-playback')); };
          a.src = url;
          a.defaultPlaybackRate = prefs?.rate ?? 1;
          a.playbackRate = prefs?.rate ?? 1;
          return a.play();
        },
        pause() { if (el?.src === url) { el.onended = null; el.onerror = null; el.pause(); } win.URL.revokeObjectURL(url); },
      };
      return clip;
    },
  };
}

/**
 * Create a speaker that reads text aloud.
 *
 * @param {object} opts
 * @param {Window} [opts.win]            Injectable window (for tests).
 * @param {(text:string)=>Promise<object>} [opts.serverSpeak]  Returns a clip (see createServerVoice).
 * @param {(engine:string)=>Promise<boolean>|boolean} [opts.serverReady]  Has the server a voice? Asked for "auto" and "local".
 * @param {()=>string} [opts.localeOf]   Returns the current UI locale.
 * @param {object} [opts.prefs]          { engine, browserVoice, rate }, see createVoicePrefs.
 * @param {(err:Error)=>void} [opts.onServerError]  The server voice failed; the browser takes over.
 */
export function createSpeaker({ win = globalThis, serverSpeak, serverReady, localeOf, prefs, onServerError } = {}) {
  const current = { audio: null, run: 0, utterances: [] };
  const halt = () => {
    current.run++;
    current.utterances = [];
    if (supportsSpeechSynthesis(win)) win.speechSynthesis.cancel();
    if (current.audio && typeof current.audio.pause === 'function') {
      try { current.audio.pause(); } catch { /* ignore */ }
    }
    current.audio = null;
    return current.run;
  };

  /** Several short utterances: some browsers stop in the middle of one long one. */
  async function speakInBrowser(text, lang, run, finish) {
    const voice = pickVoice(await loadVoices(win), lang, prefs?.browserVoice);
    if (run !== current.run) return;
    const parts = splitForSpeech(text);
    current.utterances = parts.map((part, i) => {
      const u = new win.SpeechSynthesisUtterance(part);
      u.lang = lang;
      if (voice) u.voice = voice;
      u.rate = prefs?.rate ?? 1;
      if (i === parts.length - 1) u.onend = finish;
      u.onerror = finish;
      return u;
    });
    current.utterances.forEach((u) => win.speechSynthesis.speak(u));
  }

  /** Piece by piece: the next one is fetched while the current one plays. Returns what is left unsaid. */
  async function speakFromServer(text, run) {
    const parts = splitForSpeech(text, 700, 260);
    let next = serverSpeak(parts[0]);
    for (let i = 0; i < parts.length; i++) {
      try {
        const clip = await next;
        next = i + 1 < parts.length ? serverSpeak(parts[i + 1]) : null;
        next?.catch?.(() => {}); // handled when its turn comes
        if (run !== current.run) { clip?.pause?.(); return ''; }
        current.audio = clip;
        if (!clip?.play) return '';
        await new Promise((resolve, reject) => {
          clip.onended = resolve;
          clip.onerror = reject;
          current.stop = resolve;
          Promise.resolve(clip.play()).catch(reject);
        });
        if (run !== current.run) return '';
      } catch (err) {
        if (run !== current.run) return '';
        onServerError?.(err);
        return parts.slice(i).join(' ');
      }
    }
    return '';
  }

  return {
    /**
     * Speak `text`. Cancels any in-progress speech first. `onEnd` (optional) fires once when
     * playback finishes, fails or is cancelled: the per-answer button uses it to reset its icon.
     */
    async speak(text, { lang, onEnd } = {}) {
      this.cancel();
      const run = current.run;
      let ended = false;
      const finish = () => { if (!ended) { ended = true; onEnd?.(); } };
      let clean = speakableText(text);
      if (!clean) return finish();
      const speechLang = lang || detectSpeechLang(clean, resolveSpeechLang(localeOf ? localeOf() : undefined));
      const inBrowser = supportsSpeechSynthesis(win);
      const engine = prefs?.engine ?? 'auto';
      const byServer = !!serverSpeak && (!inBrowser || engine === 'server' || (['auto', 'local'].includes(engine) && !!serverReady && await serverReady(engine)));
      if (run !== current.run) return finish();
      if (byServer) {
        clean = await speakFromServer(clean, run);
        if (!clean || run !== current.run) return finish();
      }
      if (inBrowser) return speakInBrowser(clean, speechLang, run, finish);
      return finish();
    },
    /** Stop any in-progress speech (browser utterance or server audio). */
    cancel() {
      halt();
      current.stop?.();
      current.stop = null;
    },
  };
}

// ---- listener (speech -> text) ---------------------------------------------

/**
 * Create a listener for browser-native speech-to-text using the Web Speech recognition API.
 * Returns null when the API is unavailable (caller should use the MediaRecorder fallback).
 *
 * @param {object} opts
 * @param {Window} [opts.win]
 * @param {()=>string} [opts.localeOf]
 * @param {(state:'listening'|'idle'|'error')=>void} [opts.onState]
 * @param {(text:string)=>void} [opts.onFinal]
 * @param {(text:string)=>void} [opts.onInterim]  What was understood so far, while the user speaks.
 * @param {(msg:string)=>void} [opts.onError]  The browser's error code, or 'deaf' (see deafMs).
 * @param {number} [opts.deafMs]  Listening, but not even a noise for this long: the browser gets no sound.
 * @param {number} [opts.endMs]   The browser has this long to end after a stop; then it is let go.
 */
export function createRecognitionListener({ win = globalThis, localeOf, onState, onFinal, onInterim, onError, deafMs = 9000, endMs = 2000 } = {}) {
  const Ctor = recognitionCtor(win);
  if (!Ctor) return null;
  let rec = null;
  let timer = null;
  // A recogniser can stop answering without an error and without an end (iOS 27). Nothing may wait for it forever.
  const finish = (r) => { if (rec !== r) return; clearTimeout(timer); rec = null; onState?.('idle'); };
  const letGo = (r, how) => {
    clearTimeout(timer);
    timer = setTimeout(() => { try { r.abort?.(); } catch { /* it is gone */ } finish(r); }, endMs);
    try { r[how]?.(); } catch { /* it is gone */ }
  };
  return {
    get active() { return !!rec; },
    start() {
      if (rec) return;
      const r = new Ctor();
      rec = r;
      const alive = () => { if (rec === r) clearTimeout(timer); };
      r.lang = resolveSpeechLang(localeOf ? localeOf() : undefined);
      r.interimResults = !!onInterim;
      r.maxAlternatives = 1;
      r.continuous = false;
      // Counted from the start of the sound, not from the click: the browser may ask for permission first.
      r.onaudiostart = () => {
        if (rec !== r) return;
        clearTimeout(timer);
        timer = setTimeout(() => { if (rec !== r) return; onError?.('deaf'); letGo(r, 'abort'); }, deafMs);
      };
      r.onsoundstart = alive;
      r.onspeechstart = alive;
      r.onresult = (e) => {
        if (rec !== r) return;
        alive();
        const results = Array.from(e.results ?? []);
        const text = results.map((x) => String(x?.[0]?.transcript ?? '')).join(' ').replace(/\s+/g, ' ').trim();
        if (!text) return;
        if (results.some((x) => x.isFinal === false)) onInterim?.(text);
        else onFinal?.(text);
      };
      r.onerror = (e) => { if (rec === r) onError?.(e && e.error ? String(e.error) : 'speech-error'); };
      r.onend = () => finish(r);
      onState?.('listening');
      try { r.start(); } catch (err) { onError?.(String(err?.name ?? 'speech-error')); finish(r); }
    },
    stop() {
      if (rec) letGo(rec, 'stop');
    },
  };
}

/** Mono samples (-1 to 1) as a WAV file with 16 bits per sample. */
export function encodeWav(samples, rate) {
  const d = new DataView(new ArrayBuffer(44 + samples.length * 2));
  const tag = (at, txt) => [...txt].forEach((c, i) => d.setUint8(at + i, c.charCodeAt(0)));
  tag(0, 'RIFF'); d.setUint32(4, 36 + samples.length * 2, true); tag(8, 'WAVEfmt '); d.setUint32(16, 16, true);
  d.setUint16(20, 1, true); d.setUint16(22, 1, true); d.setUint32(24, rate, true); d.setUint32(28, rate * 2, true);
  d.setUint16(32, 2, true); d.setUint16(34, 16, true); tag(36, 'data'); d.setUint32(40, samples.length * 2, true);
  samples.forEach((s, i) => { const v = Math.max(-1, Math.min(1, s)); d.setInt16(44 + i * 2, v < 0 ? v * 32768 : v * 32767, true); });
  return new Blob([d.buffer], { type: 'audio/wav' });
}

/**
 * A recording of this browser as WAV with 16000 samples a second, which Mercury's own voice reads
 * without any other program (the browser's format, WebM or MP4, would need ffmpeg on the server).
 * Returns the recording unchanged when the browser cannot convert it.
 */
export async function toWav(recording, win = globalThis) {
  const Offline = win.OfflineAudioContext || win.webkitOfflineAudioContext;
  if (!Offline || !recording?.size) return recording;
  try {
    const rate = 16000;
    const sound = await new Offline(1, 1, 44100).decodeAudioData(await recording.arrayBuffer());
    const context = new Offline(1, Math.max(1, Math.ceil(sound.duration * rate)), rate);
    const source = context.createBufferSource();
    source.buffer = sound;
    source.connect(context.destination);
    source.start();
    return encodeWav((await context.startRendering()).getChannelData(0), rate);
  } catch {
    return recording;
  }
}

/** Recognition errors after which a recording sent to the server can still work. */
export function recognitionNeedsServer(code) {
  return ['network', 'service-not-allowed', 'language-not-supported', 'deaf'].includes(String(code));
}

/**
 * An iPhone or iPad, in every browser (they all use Apple's engine; an iPad often says it is a Mac).
 * Its speech recognition hears nothing from the second time on in the same tab since iOS 27
 * (https://bugs.webkit.org/show_bug.cgi?id=326069). Recording is not affected.
 */
export function isAppleTouch(nav = globalThis.navigator) {
  return /iPad|iPhone|iPod/.test(nav?.userAgent ?? '') || (/Macintosh/.test(nav?.userAgent ?? '') && nav?.maxTouchPoints > 1);
}

/**
 * What a click on the microphone does: 'record' (Mercury writes it down), 'recognise' (the browser does),
 * 'missing' (Mercury's own voice was chosen and is not there) or 'none'.
 */
export function listenPath({ wish = 'auto', canRecord, own, canRecognise, broken, appleTouch }) {
  // Mercury's own voice was chosen so that nothing goes online: never use the browser's service instead.
  if (wish === 'local' && !canRecord) return 'missing';
  if (wish === 'browser' && canRecognise) return 'recognise';
  // Mercury's own voice is free, private and the same in every browser, so nothing else is tried first.
  if (canRecord && (own || wish === 'server' || broken || appleTouch || !canRecognise)) return 'record';
  return canRecognise ? 'recognise' : canRecord ? 'record' : 'none';
}

/** i18n key of a readable text for a microphone or recognition error (names of both browser APIs). */
export function listenErrorKey(code) {
  const c = String(code);
  if (c === 'not-allowed' || c === 'NotAllowedError' || c === 'SecurityError') return 'voice.errDenied';
  if (c === 'audio-capture' || c === 'NotFoundError' || c === 'NotReadableError') return 'voice.errNoMic';
  if (c === 'no-speech' || c === 'empty') return 'voice.errNoSpeech';
  if (c === 'deaf') return 'voice.errDeaf';
  if (c === 'mute') return 'voice.errMute';
  if (c === 'insecure') return 'voice.errInsecure';
  return 'voice.errRecognition';
}
