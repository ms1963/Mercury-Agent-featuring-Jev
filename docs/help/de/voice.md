# Sprache

Mercury kann seine Antworten vorlesen und mitschreiben, was du sagst: über das Mikrofon im Chat und bei
Sprachmemos auf Chat-Plattformen. Vorlesen (Text-zu-Sprache, TTS) und Mitschreiben (Sprache-zu-Text, STT) werden
getrennt eingestellt.

**Sprache funktioniert mit jedem Sprachmodell.** Es ist egal, ob du OpenRouter, Ollama, Anthropic oder etwas anderes
benutzt. Bietet dein Anbieter Stimmen an, kann Mercury sie verwenden. Wenn nicht, nimmt Mercury seine eigene Stimme,
die auf deinem Computer läuft.

## Mercurys eigene Stimme

Mercurys eigene Stimme spricht 31 Sprachen, darunter Deutsch und Englisch, mit fünf Frauen- und fünf Männerstimmen,
und sie schreibt Gesprochenes mit. Sie braucht weder Schlüssel noch Konto. Nach dem Laden funktioniert sie auch ohne
Internet, und nichts, was du sagst oder hörst, verlässt den Computer, auf dem Mercury läuft.

**Einmal laden.** Beide Wege laden etwa 320 MB:

- Im Browser: **Einstellungen → Sprache (Stimme) → Mercurys eigene Stimme laden**. Den Knopf drückt ein Administrator.
- Im Terminal: `mercury voice install`

Mercury lädt sie nie ungefragt. `mercury voice status` zeigt, wer gerade spricht und wer zuhört, und
`mercury voice remove` (oder **Entfernen** in den Einstellungen) löscht sie wieder. Die Dateien liegen im Ordner
`voice` in Mercurys Datenordner. Sicherungen lassen sie weg, weil man sie wieder laden kann.

Gut zu wissen:

- Sie läuft auf macOS, Windows und Linux (Intel/AMD und ARM). Alpine Linux und andere Systeme mit musl werden nicht
  unterstützt.
- Der erste Satz dauert ein paar Sekunden, weil die Stimme erst geladen wird. Solange sie geladen ist, belegt sie etwa
  1 GB Arbeitsspeicher; nach fünf Minuten ohne Benutzung gibt Mercury ihn wieder frei.
- Diktate aus dem Browser und Sprachmemos aus Telegram funktionieren ohne Weiteres. Andere Tonformate wie MP3 oder M4A
  brauchen `ffmpeg` auf dem Computer, auf dem Mercury läuft.
- Sehr lange Zahlen können falsch klingen.
- Die Stimmen sind Supertonic 3 unter der
  [Lizenz OpenRAIL-M](https://huggingface.co/Supertone/supertonic-3/resolve/main/LICENSE). Sie verbietet unter anderem
  schädliche Nutzung und verlangt den Hinweis, dass eine Maschine spricht, wenn du Gesprochenes veröffentlichst.
  Das Mitschreiben übernimmt Whisper (MIT-Lizenz). Beide laufen in sherpa-onnx (Apache 2.0).

## Sprache in der Weboberfläche

### Eine Antwort vorlesen lassen

Unter jeder Antwort im Chat steht der Knopf **Vorlesen**. Ein Druck, und Mercury liest genau diese Antwort
vor. Solange vorgelesen wird, heißt der Knopf **Stopp**; ein zweiter Druck beendet das Vorlesen. Das geht bei getippten
und gesprochenen Fragen, auch in älteren Unterhaltungen, und du musst vorher nichts einschalten.

- Es wird immer nur eine Antwort vorgelesen. Drückst du den Knopf einer anderen, wechselt Mercury zu ihr.
- Code wird ausgelassen. Besteht eine Antwort nur aus Code, sagt dir Mercury, dass es nichts vorzulesen gibt.
- Der **Lautsprecher oben rechts** im Chat hat eine andere Aufgabe: Ist er an, liest Mercury jede neue Antwort von selbst
  vor. Anfangs ist er aus. Schaltest du ihn aus, endet auch das laufende Vorlesen; die Knöpfe unter den Antworten bleiben.

### Einstellungen

Unter **Einstellungen → Sprache (Stimme)** steht alles, was Benutzer brauchen:

- **Vorlesen mit.** *Automatisch* nimmt die beste vorhandene Stimme: den Sprachdienst, wenn Mercury einen Schlüssel
  dafür hat, sonst Mercurys eigene Stimme, sonst die Stimmen deines Geräts. Du kannst auch selbst wählen.
- **Stimme und Tempo.** Stimme aus der Liste wählen und mit **Stimme anhören** ausprobieren.
- **Mikrofon.** *Automatisch* nutzt Mercurys eigene Stimme, wenn sie auf dem Server zuhört. Sonst nutzt es die
  Spracherkennung deines Browsers, und wenn der keine hat oder sie nicht antwortet, nimmt Mercury auf und der
  Sprachdienst schreibt mit. Auf iPhone und iPad nimmt Mercury dich immer auf (siehe unten). Auch hier kannst du
  selbst wählen.

### Diktieren

1. Drücke im Chat auf das Mikrofon. Es wird rot.
2. Sprich. Während Mercury dich aufnimmt, wächst ein Ring um den Knopf mit deiner Stimme: Du siehst, dass du gehört wirst.
3. Hör auf zu sprechen. Nach zwei Sekunden Stille schreibt Mercury auf, was du gesagt hast. Willst du früher aufhören,
   drücke noch einmal auf den Knopf.

Das geht beliebig oft, auch gleich nach dem letzten Mal. Der Text kommt in das Eingabefeld. Mit der Hand
oben rechts (**Sprache autom. senden**) wird er sofort abgeschickt.

Browser erlauben das Mikrofon nur über `https://` und auf `localhost`. Beim ersten Mal fragen sie um Erlaubnis.

**iPhone und iPad.** Alle Browser nutzen dort die Spracherkennung von Apple. Seit iOS 27 arbeitet sie in einem Tab nur
beim ersten Mal; danach ist das Mikrofon an, aber es wird nichts gehört
([WebKit-Fehler 326069](https://bugs.webkit.org/show_bug.cgi?id=326069)). Deshalb nimmt Mercury dich dort auf und schreibt
selbst mit. Dafür braucht der Server einen Sprachdienst oder Mercurys eigene Stimme. Fehlt beides, muss Mercury den Browser
nehmen und sagt dir, wenn er nichts hört.

**Ein Hinweis, dass das Mikrofon erlaubt ist.** Chrome zeigt ihn auf iPhone und iPad jedes Mal, wenn das Mikrofon geöffnet
wird. Er verschwindet von selbst, du musst nichts tun. Mercury könnte ihn nur vermeiden, wenn das Mikrofon ständig offen
bliebe.

**"Das Mikrofon liefert keinen Ton."** Schließe den Tab und öffne Mercury in einem neuen. Das hilft auch einmal nach einem
Update, wenn in diesem Tab vorher die Spracherkennung des Browsers benutzt wurde.

## Welche Stimme "automatisch" nimmt

`auto` ist der Standard für `voice.tts.provider` und `voice.stt.provider`. Mercury nimmt das Erste, was da ist:

1. OpenAI, wenn es einen OpenAI-Schlüssel gibt.
2. OpenRouter, wenn es einen OpenRouter-Schlüssel gibt.
3. Mercurys eigene Stimme, wenn sie geladen ist.

Der im LLM-Panel eingetragene Schlüssel genügt; `OPENAI_API_KEY` und `OPENROUTER_API_KEY` funktionieren ebenso. Fällt
der Dienst aus, zum Beispiel weil das Guthaben leer ist, springt Mercurys eigene Stimme ein, wenn sie geladen ist,
und **Einstellungen → Sprache (Stimme)** nennt den Grund. Umgekehrt macht Mercury das nie: Wer `local` wählt, schickt
nichts an einen Dienst.

```sh
mercury voice use tts local        # immer mit Mercurys eigener Stimme sprechen
mercury voice use stt local        # immer mit ihr zuhören
mercury voice use tts auto         # zurück zu automatisch
```

## Datenschutz und Kosten

Ein Sprachdienst bekommt den Text der Antwort und beim Diktieren die Aufnahme, und er berechnet das. Mercurys eigene
Stimme schickt nichts weg und kostet nichts. Die Stimmen deines Geräts bleiben normalerweise auf dem Gerät, manche
Browser bieten aber auch Online-Stimmen an. Die Spracherkennung des Browsers ist oft ein Online-Dienst: Chrome und
Edge schicken den Ton an Google oder Microsoft.

## Benannte Presets — ein Befehl (empfohlen)

Der schnellste Weg, die STT/TTS-Lösung (offline oder online) auszutauschen, ist ein benanntes
Preset. Jedes Preset bündelt die passenden Schlüssel `provider` / `baseUrl` / `command` / `model`
für eine bekannte Engine, sodass du sie nicht einzeln setzen musst.

```sh
mercury voice presets              # alle STT- und TTS-Presets mit Offline/Online-Kennzeichnung auflisten
mercury voice use stt whisper      # vollständig offline, lokales CLI-STT
mercury voice use tts kokoro       # selbst gehostetes quelloffenes TTS (Kokoro-FastAPI)
mercury voice use tts openai       # kommerzielles OpenAI-Cloud-TTS
mercury voice use tts local        # Mercurys eigene Stimme
mercury voice use tts auto         # zurück zum Standard
mercury voice show                 # aktuelle Sprachkonfiguration anzeigen
```

`use` schreibt den **gesamten** `voice.stt`- oder `voice.tts`-Block in einer deklarativen
Neukonfiguration, sodass keine veralteten Schlüssel der vorherigen Engine zurückbleiben.

- **STT-Presets:** `auto` (der Standard), `local` (offline, Mercurys eigene Stimme), `openai` (online, kommerziell), `speaches` (offline, selbst gehostet,
  faster-whisper), `whisper` (offline, lokales CLI).
- **TTS-Presets:** `auto` (der Standard), `local` (offline, Mercurys eigene Stimme), `openai` (online, kommerziell), `openedai` (offline, selbst gehostet),
  `kokoro` (offline, selbst gehostet), `piper` (offline, lokales CLI), `edge-tts` (online, kostenlos).

Die einzelnen Schlüssel unten bleiben für die Feinabstimmung nach dem Anwenden eines Presets
verfügbar.

## Sprache-zu-Text — `voice.stt.provider`

- `auto` (Standard) — das Erste, was da ist: OpenAI, OpenRouter, Mercurys eigene Stimme (siehe oben).
- `local` — Mercurys eigene Stimme, vollständig offline. Braucht einmal `mercury voice install`.
- `openrouter` — die Audiomodelle von OpenRouter, mit dem OpenRouter-Schlüssel.
- `openai` / `openai-compatible` — OpenAI-Stil `POST {baseUrl}/audio/transcriptions`.
  Mit der Standard-`baseUrl` (`https://api.openai.com/v1`) ist dies die kommerzielle Whisper-API
  und benötigt einen Schlüssel in `OPENAI_API_KEY`. **Richte `voice.stt.baseUrl` auf einen selbst
  gehosteten Server**, der dieselbe Route bereitstellt (z. B. faster-whisper-server, Speaches), um
  vollständig quelloffen zu arbeiten — der Schlüssel ist für Nicht-OpenAI-Hosts optional.
- `whisper` / `command` — lokales CLI (vollständig offline). Verwendet `voice.stt.command`.
- `mock` — nur für Tests; nur verfügbar, wenn `MERCURY_ENABLE_MOCK=1` gesetzt ist.

Schlüssel: `voice.stt.baseUrl`, `voice.stt.apiKeyEnv` (Standard `OPENAI_API_KEY`),
`voice.stt.model` (Standard `whisper-1`), `voice.stt.format`, `voice.stt.command`.

## Text-zu-Sprache — `voice.tts.provider`

- `auto` (Standard) — das Erste, was da ist: OpenAI, OpenRouter, Mercurys eigene Stimme (siehe oben).
- `local` — Mercurys eigene Stimme, vollständig offline. Braucht einmal `mercury voice install`.
- `openrouter` — die Audiomodelle von OpenRouter, mit dem OpenRouter-Schlüssel.
- `openai` / `openai-compatible` — OpenAI-Stil `POST {baseUrl}/audio/speech`. Richte
  `voice.tts.baseUrl` auf einen selbst gehosteten Server (z. B. openedai-speech, Kokoro-FastAPI)
  für einen quelloffenen Wechsel.
- `piper` — offline neuronales TTS (MIT/Apache-Ökosystem), über `voice.tts.command`.
- `edge-tts` — kostenlose Microsoft-Edge-Stimmen (benötigt das `edge-tts`-CLI).
- `command` — beliebiges eigenes CLI.
- `mock` — nur für Tests; nur verfügbar, wenn `MERCURY_ENABLE_MOCK=1` gesetzt ist.

Schlüssel: `voice.tts.baseUrl`, `voice.tts.apiKeyEnv` (Standard `OPENAI_API_KEY`),
`voice.tts.model` (Standard `gpt-4o-mini-tts`), `voice.tts.voice` (Standard `alloy`),
`voice.tts.format` (Standard `mp3`), `voice.tts.command`.

## Wechseln (Beispiele)

```sh
# Mercurys eigene Stimme: kein Anbieter, kein Schlüssel
mercury voice install
mercury config set voice.stt.provider local
mercury config set voice.tts.provider local

# Kommerzielles OpenAI
mercury config set voice.stt.provider openai
mercury config set voice.tts.provider openai

# Quelloffen, selbst gehostet, OpenAI-kompatibel — keine Codeänderung, nur eine baseUrl
mercury config set voice.stt.baseUrl http://localhost:8000/v1
mercury config set voice.tts.baseUrl http://localhost:8080/v1

# Andere lokale Programme, die du selbst installiert hast (piper ist offline, edge-tts ist online)
mercury config set voice.stt.provider whisper
mercury config set voice.tts.provider piper
mercury config set voice.tts.provider edge-tts
```
