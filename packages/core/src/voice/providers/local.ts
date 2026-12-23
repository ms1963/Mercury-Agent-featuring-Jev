/** Mercury's own voice (v5.21.0): speaking and listening on this computer, without any provider. See ../local. */
import { join } from 'node:path';
import { MercuryError, newId } from '../../types/common.js';
import type { LocalVoice } from '../local/install.js';
import { LOCAL_VOICES } from '../local/manifest.js';
import { detectLanguage, speakable, spokenText } from '../local/text.js';
import type { SpeechResult, SttPort, TtsPort } from '../ports.js';

export class LocalSttPort implements SttPort {
  readonly provider = 'local';
  constructor(private local: LocalVoice) {}

  async transcribe(path: string, _mime: string): Promise<string> {
    return (await this.local.use().transcribe({ path })).text;
  }
}

export class LocalTtsPort implements TtsPort {
  readonly provider = 'local';
  constructor(private local: LocalVoice, private voice: string, private outDir: string, private locale?: string) {}

  async speak(text: string, voice?: string): Promise<SpeechResult> {
    const engine = this.local.use();
    const lang = detectLanguage(text, this.locale);
    if (lang === 'na') throw new MercuryError("Mercury's own voice cannot read this language aloud.", 'voice_language', 'voice');
    const said = spokenText(text, lang);
    if (!speakable(said)) throw new MercuryError('There is nothing to read aloud in this text.', 'voice_nothing_to_say', 'voice');
    const path = join(this.outDir, `${newId('tts')}.wav`);
    const id = (v: string | undefined) => LOCAL_VOICES.findIndex((x) => x.id === v);
    await engine.speak({ text: said, lang, voice: Math.max(0, id(voice) >= 0 ? id(voice) : id(this.voice)), out: path });
    return { path, mime: 'audio/wav' };
  }
}
