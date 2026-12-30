# Voice

Mercury can read its answers aloud, and it can write down what you say: with the microphone in the chat and with
voice memos on chat platforms. Reading aloud (text-to-speech, TTS) and writing down (speech-to-text, STT) are set
separately.

**Voice works with every language model.** It does not matter whether you use OpenRouter, Ollama, Anthropic or
anything else. If your provider offers voices, Mercury can use them. If not, Mercury uses its own voice, which runs
on your computer.

## Mercury's own voice

Mercury's own voice speaks 31 languages, English and German among them, with five female and five male voices, and
it writes down speech. It needs no key and no account. After the download it also works without internet, and nothing
you say or hear leaves the computer Mercury runs on.

**Download it once.** Either way takes about 320 MB:

- In the browser: **Settings → Voice → Download Mercury's own voice**. An administrator has to press the button.
- In a terminal: `mercury voice install`

Mercury never downloads it without being asked. `mercury voice status` shows who speaks and who listens now, and
`mercury voice remove` (or **Remove** in the settings) deletes it again. The files are in the folder `voice` inside
Mercury's data folder. Backups leave them out, because they can be downloaded again.

Good to know:

- It runs on macOS, Windows and Linux (Intel/AMD and ARM). Alpine Linux and other systems with musl are not supported.
- The first sentence takes a few seconds, because the voice has to be loaded. While it is loaded it uses about 1 GB of
  memory; after five minutes without use Mercury gives the memory back.
- Dictation from the browser and voice memos from Telegram work as they are. Other sound formats, such as MP3 or M4A,
  need `ffmpeg` on the computer Mercury runs on.
- Very long numbers can come out wrong.
- The voices are Supertonic 3, under the
  [OpenRAIL-M licence](https://huggingface.co/Supertone/supertonic-3/resolve/main/LICENSE). Among other things it
  forbids harmful use, and it asks you to say that a machine is speaking when you publish something they say. Speech
  is written down by Whisper (MIT licence). Both run in sherpa-onnx (Apache 2.0).

## Voice in the Web UI

### Have an answer read aloud

Below every answer in the chat is the button **Read aloud**. Press it and Mercury reads that answer. While
it reads, the button says **Stop**: press it again to end the reading. It works for typed and spoken questions, for older
conversations, and without switching anything on first.

- Only one answer is read at a time. Pressing the button of another answer changes to that one.
- Code is left out. If an answer is nothing but code, Mercury tells you that there is nothing to read.
- The **loudspeaker at the top right** of the chat is something else: when it is on, Mercury reads every new answer by
  itself. It is off at first. Switching it off also stops the reading, and the buttons below the answers stay.

### Settings

**Settings → Voice** has everything a user needs:

- **Read aloud with.** *Automatic* takes the best voice there is: the speech service if Mercury has a key for one,
  otherwise Mercury's own voice, otherwise the voices of your device. You can also choose one of them yourself.
- **Voice and speed.** Pick a voice from the list and press **Listen to this voice** to hear a sample.
- **Microphone.** *Automatic* uses Mercury's own voice if it is the one that listens on the server. Otherwise it uses
  the speech recognition of your browser, and if the browser has none or it does not answer, Mercury records you and
  the speech service writes it down. On an iPhone or iPad Mercury always records you (see below). You can also choose
  one of them yourself.

### Dictate

1. Press the microphone in the chat. It turns red.
2. Speak. While Mercury records you, a ring around the button grows with your voice: it shows that you are heard.
3. Stop speaking. After two seconds of silence Mercury writes down what you said. To end sooner, press the button again.

You can do this as often as you like, also right after the last time. The text goes into the input box. With the
hand at the top right (**Auto-send voice**) it is sent at once.

Browsers allow the microphone only on `https://` addresses and on `localhost`. They ask for permission the first time.

**iPhone and iPad.** All browsers there use Apple's speech recognition. Since iOS 27 it works only the first time in a
tab; after that the microphone is on but nothing is heard
([WebKit bug 326069](https://bugs.webkit.org/show_bug.cgi?id=326069)). So Mercury records you there and writes it down
itself. This needs a speech service or Mercury's own voice on the server. If there is neither, Mercury has to use the
browser and tells you when it hears nothing.

**A notice that the microphone is allowed.** Chrome on an iPhone or iPad shows it each time the microphone is opened. It
goes away by itself and you need not do anything. Mercury could avoid it only by keeping the microphone open all the time.

**"The microphone gives no sound."** Close the tab and open Mercury in a new one. This also helps once after an update,
if the speech recognition of the browser was used in that tab before.

## Which voice "automatic" takes

`auto` is the default for `voice.tts.provider` and `voice.stt.provider`. Mercury takes the first one that is there:

1. OpenAI, if there is an OpenAI key.
2. OpenRouter, if there is an OpenRouter key.
3. Mercury's own voice, if it is downloaded.

The key entered in the LLM panel is enough; `OPENAI_API_KEY` and `OPENROUTER_API_KEY` work as well. If the service
fails, for example because the balance is empty, Mercury's own voice steps in when it is downloaded, and
**Settings → Voice** shows the reason. Mercury never does this the other way round: if you choose `local`, nothing is
sent to a service.

```sh
mercury voice use tts local        # always speak with Mercury's own voice
mercury voice use stt local        # always listen with it
mercury voice use tts auto         # back to automatic
```

## Privacy and cost

A speech service receives the text of the answer, and the recording when you dictate, and it bills for that.
Mercury's own voice sends nothing and costs nothing. The voices of your device normally stay on the device, but some
browsers also offer online voices. Browser speech recognition is often an online service: Chrome and Edge send the
sound to Google or Microsoft.

## Named presets — one command (recommended)

The fastest way to exchange the STT/TTS solution (offline or online) is a named preset. Each
preset bundles the right `provider` / `baseUrl` / `command` / `model` keys for a known engine, so
you don't have to set them individually.

```sh
mercury voice presets              # list all STT and TTS presets with offline/online tags
mercury voice use stt whisper      # fully offline local CLI STT
mercury voice use tts kokoro       # self-hosted open-source TTS (Kokoro-FastAPI)
mercury voice use tts openai       # commercial OpenAI cloud TTS
mercury voice use tts local        # Mercury's own voice
mercury voice use tts auto         # back to the default
mercury voice show                 # show the current voice configuration
```

`use` writes the **entire** `voice.stt` or `voice.tts` block in one declarative reconfiguration,
so no stale keys from the previous engine remain.

- **STT presets:** `auto` (the default), `local` (offline, Mercury's own voice), `openai` (online, commercial), `speaches` (offline, self-hosted
  faster-whisper), `whisper` (offline, local CLI).
- **TTS presets:** `auto` (the default), `local` (offline, Mercury's own voice), `openai` (online, commercial), `openedai` (offline, self-hosted),
  `kokoro` (offline, self-hosted), `piper` (offline, local CLI), `edge-tts` (online, free).

The individual keys below are still available for fine-tuning after applying a preset.

## Speech-to-text — `voice.stt.provider`

- `auto` (default) — the first one available: OpenAI, OpenRouter, Mercury's own voice (see above).
- `local` — Mercury's own voice, fully offline. Needs `mercury voice install` once.
- `openrouter` — the audio models of OpenRouter, with the OpenRouter key.
- `openai` / `openai-compatible` — OpenAI-style `POST {baseUrl}/audio/transcriptions`.
  With the default `baseUrl` (`https://api.openai.com/v1`) this is the commercial Whisper API and
  needs a key in `OPENAI_API_KEY`. **Point `voice.stt.baseUrl` at a self-hosted server** that
  exposes the same route (e.g. faster-whisper-server, Speaches) to go fully open source — the key
  becomes optional for non-OpenAI hosts.
- `whisper` / `command` — local CLI (fully offline). Uses `voice.stt.command` (default
  `whisper {input} --model base --output_format txt --output_dir {outdir}`).
- `mock` — test-only; available only when `MERCURY_ENABLE_MOCK=1`.

Keys: `voice.stt.baseUrl`, `voice.stt.apiKeyEnv` (default `OPENAI_API_KEY`), `voice.stt.model`
(default `whisper-1`), `voice.stt.format`, `voice.stt.command`.

## Text-to-speech — `voice.tts.provider`

- `auto` (default) — the first one available: OpenAI, OpenRouter, Mercury's own voice (see above).
- `local` — Mercury's own voice, fully offline. Needs `mercury voice install` once.
- `openrouter` — the audio models of OpenRouter, with the OpenRouter key.
- `openai` / `openai-compatible` — OpenAI-style `POST {baseUrl}/audio/speech`. Point
  `voice.tts.baseUrl` at a self-hosted server (e.g. openedai-speech, Kokoro-FastAPI) for an
  open-source swap.
- `piper` — offline neural TTS (MIT/Apache ecosystem), via `voice.tts.command`
  (default `piper --model {voice} --output_file {output}`, text on stdin).
- `edge-tts` — free Microsoft Edge voices (needs the `edge-tts` CLI).
- `command` — any custom CLI.
- `mock` — test-only; available only when `MERCURY_ENABLE_MOCK=1`.

Keys: `voice.tts.baseUrl`, `voice.tts.apiKeyEnv` (default `OPENAI_API_KEY`), `voice.tts.model`
(default `gpt-4o-mini-tts`), `voice.tts.voice` (default `alloy`), `voice.tts.format`
(default `mp3`), `voice.tts.command`.

## Switching (examples)

```sh
# Mercury's own voice: no provider, no key
mercury voice install
mercury config set voice.stt.provider local
mercury config set voice.tts.provider local

# Commercial OpenAI
mercury config set voice.stt.provider openai
mercury config set voice.tts.provider openai

# Open source, self-hosted, OpenAI-compatible — zero code change, just a baseUrl
mercury config set voice.stt.baseUrl http://localhost:8000/v1
mercury config set voice.tts.baseUrl http://localhost:8080/v1

# Other local programs you installed yourself (piper is offline, edge-tts is online)
mercury config set voice.stt.provider whisper
mercury config set voice.tts.provider piper
mercury config set voice.tts.provider edge-tts
```
