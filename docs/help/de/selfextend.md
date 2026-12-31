# Selbst-erweiternde Tools (dynamische Tool-Synthese)

Mercury sieht sich deine aktuellen und früheren Anfragen an, erkennt, welche Werkzeuge ihm fehlten, und kann
sie **selbst bauen**. Dies ist eine **hochriskante** Funktion: Mercury schreibt und führt Code aus, den es
selbst verfasst hat. Deshalb ist sie **STANDARDMÄSSIG DEAKTIVIERT** und jeder Schritt ist abgesichert.

> Solange `selfExtension.enabled = false` (Standard) ist, ist das gesamte Subsystem ein hartes No-op:
> Es werden keine Lücken verfolgt, keine Entwürfe erstellt, nichts registriert, und die
> CLI/Web/API-Oberflächen antworten mit einer lokalisierten „deaktiviert"-Meldung. Der Hauptschalter
> ist der Not-Aus.

## Die Pipeline (jeder Schritt abgesichert)

1. **Eine Lücke erkennen.** Mercury prüft jeden abgeschlossenen Lauf und alle `lookBackHours` Stunden auch
   frühere Läufe (beim ersten Mal bis zu 90 Tage zurück, zwei Minuten nach dem Start des Servers). Es sucht nach
   Anzeichen für ein fehlendes Werkzeug: Du hast eines verlangt, die Antwort sagt, dass etwas nicht möglich war,
   Programme wurden nur für diesen einen Zweck geschrieben, ein Werkzeug wurde viermal oder öfter aufgerufen,
   Aufrufe schlugen wiederholt fehl oder das Ergebnis wurde schlecht bewertet. Danach liest ein Modell die
   Anfrage und die Aufrufe und sagt, was fehlte. Texte aus Webseiten, Mails oder Dateien bekommt es nie zu sehen.
   Manche Lücken brauchen eine Einstellung statt eines Werkzeugs, zum Beispiel einen Schlüssel für die Websuche;
   sie stehen mit einem Rat in der Liste. Ein Werkzeug, das du verlangst, wird sofort gebaut. Eine Lücke, die
   Mercury selbst bemerkt, wird nach `missThreshold` Läufen (Standard **3**) geschlossen, höchstens
   `maxBuildsPerDay` pro Tag.
2. **Verfassen (LLM).** Ein injizierter LLM-Runner wird gebeten, einen Entwurf zu verfassen: einen
   Tool-Namen, eine Beschreibung, ein Eingabeschema, eine Implementierung (Python oder Node), einen
   **generierten Unit-Test** und ein **Fähigkeitsmanifest nach dem Least-Privilege-Prinzip**, das
   genau deklariert, was das Tool benötigt (Dateisystem / Netzwerk / bestimmte Hosts / Shell).
3. **Validierung (vor der Registrierung).** Der Entwurf muss der Reihe nach bestehen:
   - **Manifest-Richtlinie (Deny-by-default):** Jede vom Entwurf angeforderte Fähigkeit muss in der
     Konfiguration ausdrücklich gewährt sein. Ein Entwurf, der eine nicht deklarierte oder unzulässige
     Fähigkeit anfordert, wird **abgelehnt** — Mercury erweitert niemals seine eigenen Rechte.
   - **Kompilierprüfung:** Die Implementierung muss kompilieren (`python3 -m py_compile` /
     `node --check`), ausgeführt außerhalb des Prozesses mit bereinigter Umgebung und Zeitlimit.
   - **Generierter Unit-Test:** Der zusammen mit dem Tool verfasste Test muss bestehen, erneut
     außerhalb des Prozesses.

   Schlägt eine Prüfung fehl, bekommt der Verfasser den Fehler und versucht es erneut, bis zu `maxRepairs`-mal.
   Ein Entwurf, der dann noch scheitert, wird nie zu einem registrierten Tool.
4. **Freigabe-Gating.** Ein validierter Entwurf wird als **PENDING** gespeichert. Er kann nicht
   laufen, bis ein Mensch ihn freigibt (`selfextend approve <id>`), es sei denn,
   `selfExtension.autoApprove = true` ist ausdrücklich konfiguriert. Eine Ablehnung
   (`selfextend deny <id>`) markiert ihn dauerhaft als nicht ausführbar und entfernt jeden
   persistierten Ordner.
5. **Sandbox-Ausführung.** Freigegebene Tools werden als **polyglotte Tool-Ordner** (`tool.json` +
   `main.py` / `main.mjs`) unter `<dataDir>/synth-tools/` persistiert und laufen **außerhalb des
   Prozesses** hinter der bestehenden Sandbox-Grenze — niemals per `eval` in der Haupt-Laufzeit. Die
   Umgebung wird von Geheimnissen bereinigt, Ausgabe und Zeit sind begrenzt. Mit dem Docker-Backend ist das
   Netzwerk gesperrt, solange das Manifest es nicht deklariert. Das Host-Backend kann es nicht sperren; dort
   werden die Hosts nur im Entwurf geprüft.
6. **Herkunft & Audit.** Jedes Verfassen / Validieren / Freigeben / Ablehnen / Ausführen wird im
   Audit-Log festgehalten, und jeder Tool-Ordner führt eine `.synth.json` mit seiner Herkunft
   (Fähigkeit, Prompt-Digest, Manifest, Validierungsergebnis, Freigebender).
7. **Persistenz.** Freigegebene Tools werden beim nächsten Start automatisch neu geladen, sodass die
   Fähigkeit über Sitzungen hinweg erhalten bleibt.

## Verwendung

Am einfachsten verlangst du das Werkzeug im Chat: „Baue ein Werkzeug, das CSV-Dateien in JSON umwandelt". Mercury
baut und testet es mit seinem Tool `extend_yourself` und benutzt es noch in derselben Antwort, wenn es
freigegeben ist. Auf der Kommandozeile:

```
mercury selfextend status [--json]
mercury selfextend enable | disable
mercury selfextend list [pending|approved|denied] [--json]
mercury selfextend gaps [--json]
mercury selfextend reflect [--no-build] [--json]
mercury selfextend build <Lücken-ID> [--json]
mercury selfextend dismiss <Lücken-ID>
mercury selfextend hosts [add|remove <Host...>]
mercury selfextend synthesize <capability...> [--json]
mercury selfextend approve <id>
mercury selfextend deny <id>
```

- `status` — zeigt, ob die Funktion aktiviert ist, sowie die aktuelle Richtlinie + Zähler. `--json`
  für Rohdaten.
- `enable` / `disable` — schaltet `selfExtension.enabled` in der Konfigurationsdatei um (der
  Haupt-Not-Aus).
- `list [state]` — listet synthetisierte Tools auf, optional gefiltert nach `pending` / `approved` /
  `denied`.
- `gaps` — was fehlte, in wie vielen Fällen, der Zustand und ein Rat.
- `reflect` — sieht frühere Anfragen jetzt durch. Mit `--no-build` werden Lücken nur aufgelistet.
- `build <Lücken-ID>` — baut jetzt das Werkzeug für eine Lücke.
- `dismiss <Lücken-ID>` — diese Lücke ist nicht gewünscht; Mercury baut sie nicht.
- `hosts` — zeigt oder ändert die Hosts, die selbst gebaute Werkzeuge erreichen dürfen.
- `synthesize <capability...>` — verfasst + validiert jetzt ein Tool für eine Fähigkeit (erstellt
  einen PENDING-Eintrag). Schlägt deutlich fehl, wenn die Funktion deaktiviert ist.
- `approve <id>` — gibt ein validiertes Tool für seinen ersten Lauf frei (persistiert +
  registriert es sofort).
- `deny <id>` — lehnt ein Tool ab (es kann nie laufen) und entfernt jeden persistierten Ordner.

## Konfiguration

Unter `selfExtension:` in der Konfigurationsdatei:

| Schlüssel | Standard | Bedeutung |
|-----------|----------|-----------|
| `enabled` | `false` | Haupt-Not-Aus. Alles ist ein No-op, solange false. |
| `missThreshold` | `3` | In wie vielen Läufen ein Werkzeug gefehlt haben muss, bevor Mercury es unaufgefordert baut. |
| `autoApprove` | `false` | Wenn true, werden validierte Tools automatisch freigegeben (NICHT empfohlen). |
| `reflect` | `true` | Nach jedem Lauf und in früheren Läufen nach fehlenden Werkzeugen suchen. |
| `autoBuild` | `true` | Erkannte fehlende Werkzeuge unaufgefordert bauen. Mit `false` werden Lücken nur aufgelistet. |
| `maxBuildsPerDay` | `3` | Obergrenze für unaufgefordertes Bauen in 24 Stunden. |
| `maxRepairs` | `2` | Wie oft ein gescheiterter Entwurf zum Verfasser zurückgeht (0 bis 5). |
| `lookBackHours` | `24` | Abstand, in dem frühere Anfragen geprüft werden. `0`: nur mit `reflect`. |
| `allowFilesystem` | `false` | Erlaubt Entwürfen, Dateisystemzugriff zu deklarieren. |
| `allowNetwork` | `false` | Erlaubt Entwürfen, Netzwerkzugriff zu deklarieren. |
| `allowedHosts` | `[]` | Exakte Hosts oder `*.suffix`-Platzhalter, die ein vernetzter Entwurf erreichen darf. |
| `allowShell` | `false` | Erlaubt Entwürfen, Shell-Zugriff zu deklarieren (dringend abgeraten). |
| `runtimes` | `['python','node']` | Welche Laufzeiten ein Entwurf anvisieren darf. |
| `timeoutMs` | `15000` | Wanduhr-Limit pro Ausführung (Kompilieren, Test und Lauf). |
| `maxOutputChars` | `20000` | Ausgabe-Obergrenze pro Ausführung. |
| `dir` | *(dataDir/synth-tools)* | Wo freigegebene Tool-Ordner persistiert werden. |

Du kannst die Funktion auch über die Web-Oberfläche (**Self-Extend**-Panel, nur Admin) und über die
API umschalten (`GET /api/selfextend`, `POST /api/selfextend/toggle|config|reflect`,
`POST /api/selfextend/gaps/:id/build|dismiss`, `POST /api/selfextend/:id/approve|deny`).

## Warum wurde kein Werkzeug gebaut?

`mercury selfextend gaps` zeigt es. Eine Lücke im Zustand `blocked` nennt das fehlende Recht: einen Host,
Dateizugriff oder Befehle. Erlaube einen Host mit `mercury selfextend hosts add api.example.com` oder setze
`allowFilesystem` oder `allowShell`, und führe dann `build` aus. Eine Lücke im Zustand `draft` hat ein fertiges
Werkzeug, das auf deine Freigabe wartet. Unaufgefordert baut Mercury nur aus Läufen eines Administrators. Ein
Werkzeug mit Datei- oder Befehlszugriff, das aus Läufen mit Inhalten von außen abgeleitet wurde, wartet auch bei
`autoApprove` auf die Freigabe.

## Sicherheit / Bedrohungsmodell

Siehe den eigenen Abschnitt zum Bedrohungsmodell in `docs/USER_GUIDE.md` und `docs/CHANGELOG_DETAILS.md` (§2b). Kurz gesagt
sind die Gegenmaßnahmen: **standardmäßig deaktiviert (Not-Aus)**, **Fähigkeitsmanifest nach
Deny-by-default**, **keine impliziten Geheimnisse** an generierten Code, **verpflichtende Freigabe vor
dem ersten Lauf**, ein **Validierungs- + generierter-Test-Gate vor der Registrierung**,
**Out-of-Process-Sandbox-Ausführung** (niemals `eval`), **Ressourcen-/Zeit-/Ausgabe-Limits**, ein
**vollständiger Audit-Trail mit Herkunft** und **Ablehnung überprivilegierter Entwürfe**.

### Ehrlicher Status

Die Tests verwenden ein Modell mit festem Skript und echte lokale Kompilier- und Test-Runner. Zusätzlich wurden
vier verschiedene Anfragen aus dem echten Betrieb mit echten Modellen wiederholt: Drei verlangten ein Werkzeug und
alle drei bekamen eines, das funktionierte, in 36 bis 101 Sekunden. Die vierte war eine Frage und wurde als Frage
beantwortet. Ein generierter Test beweist nur, was er prüft; sieh dir ein Werkzeug also an, bevor du es
freigibst. Die Ausführung in der Docker-Sandbox wird in CI nicht geprüft.

## Synthetisierte Tools bearbeiten und löschen

Admins können die Beschreibung eines synthetisierten Tools ändern (`PATCH /api/selfextend/:id`,
Web UI **Bearbeiten**, `mercury selfextend edit <id> --description d`). Sie können es auch löschen:
Datensatz, Ordner und Live-Registrierung werden entfernt (`DELETE /api/selfextend/:id`,
`mercury selfextend delete <id>`). Beides wird protokolliert (`synth.edited`, `synth.deleted`).
