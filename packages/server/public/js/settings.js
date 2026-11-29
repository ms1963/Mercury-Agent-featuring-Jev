/**
 * Shared user-preference store — the single source of truth for theme, locale, voice toggles and
 * chat defaults. Both the scattered controls (sidebar foot theme/locale, chat voice toggles and
 * model/pattern/personality selects) and the unified Settings panel read/write through here, so
 * state is never duplicated. Storage is injectable (defaults to localStorage) for unit testing.
 */

const defaultStorage = typeof localStorage !== 'undefined' ? localStorage : null;

/** Canonical localStorage keys. Theme/locale/voice keys are kept identical to the originals so
 *  pre-existing preferences keep working after this refactor. */
export const SETTINGS_KEYS = {
  theme: 'mercury.theme',
  locale: 'mercury.locale',
  autospeak: 'mercury.voice.autospeak',
  autosend: 'mercury.voice.autosend',
  model: 'mercury.chat.model',
  pattern: 'mercury.chat.pattern',
  personality: 'mercury.chat.personality',
};

/** Build a settings accessor over a given storage (any object with getItem/setItem/removeItem). */
export function createSettings(storage = defaultStorage) {
  const getBool = (k) => storage?.getItem(k) === '1';
  const setBool = (k, v) => storage?.setItem(k, v ? '1' : '0');
  const getStr = (k) => storage?.getItem(k) ?? '';
  const setStr = (k, v) => (v ? storage?.setItem(k, v) : storage?.removeItem(k));
  return {
    get autospeak() { return getBool(SETTINGS_KEYS.autospeak); },
    set autospeak(v) { setBool(SETTINGS_KEYS.autospeak, v); },
    get autosend() { return getBool(SETTINGS_KEYS.autosend); },
    set autosend(v) { setBool(SETTINGS_KEYS.autosend, v); },
    get theme() { return getStr(SETTINGS_KEYS.theme); },
    set theme(v) { setStr(SETTINGS_KEYS.theme, v); },
    get locale() { return getStr(SETTINGS_KEYS.locale); },
    set locale(v) { setStr(SETTINGS_KEYS.locale, v); },
    get model() { return getStr(SETTINGS_KEYS.model); },
    set model(v) { setStr(SETTINGS_KEYS.model, v); },
    get pattern() { return getStr(SETTINGS_KEYS.pattern); },
    set pattern(v) { setStr(SETTINGS_KEYS.pattern, v); },
    get personality() { return getStr(SETTINGS_KEYS.personality); },
    set personality(v) { setStr(SETTINGS_KEYS.personality, v); },
  };
}

/** Process-wide settings bound to localStorage (used by the app; tests use createSettings(mock)). */
export const settings = createSettings();

/** Apply a theme: set the document attribute and persist via the shared store. Safe without a DOM. */
export function applyTheme(theme) {
  if (typeof document !== 'undefined') document.documentElement.dataset.theme = theme;
  settings.theme = theme;
}
