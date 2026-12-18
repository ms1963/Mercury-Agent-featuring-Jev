# Verdiente Autonomie (Belege, Stufen, Rückgängig)

Seit v5.16.0 verdient sich Mercury Vertrauen pro Werkzeug, statt es vorauszusetzen. Drei Teile
wirken zusammen: ein signierter Beleg für jeden Lauf, eine Autonomiestufe pro Werkzeug, die durch
fehlerfreie Aufrufe verdient wird, und Rückgängig für die Arbeitsbereichsdateien, die ein Lauf
geändert hat.

## Belege

Nach jedem Lauf, der mindestens ein Werkzeug aufgerufen hat, stellt Mercury einen Beleg aus. Er
listet jede Aktion (Werkzeug, Risikoklasse, ein Hash der Argumente, Ergebnis, wer zugestimmt hat,
die passende Richtlinienregel, ob sie rückgängig gemacht werden kann, ein kurzer Ausschnitt der
Ausgabe und die verwendete Autonomiestufe), die Tokens und Kosten des Laufs und einen Anker in die
Audit-Kette. Der Beleg wird gehasht, mit dem Audit-Schlüssel signiert und als Audit-Eintrag
`receipt.issued` festgehalten.

- Web-Oberfläche: Unter der Antwort erscheint eine Beleg-Karte. Aufklappen zeigt die Aktionen,
  dann **Prüfen** oder
  **Dateiänderungen rückgängig machen**. Frühere Sitzungen zeigen dieselbe Karte.
- CLI: `mercury receipt list`, `mercury receipt <runId>`, `mercury receipt verify <runId>`.
- Chat-Apps (Telegram, Discord, ...): Antworten enden mit einer kurzen Belegzeile der Form
  `Receipt <id>: <n> actions, <n> approvals, <cost>. Reply /undo <id> to revert file changes.`
  (der Rückgängig-Hinweis erscheint nur, wenn der Lauf Dateien geändert hat). `/receipt <id>`
  zeigt den Beleg, `/undo <id>` macht den Lauf rückgängig. In einer Chat-App braucht `/undo`
  immer eine Beleg- oder Lauf-ID; um den letzten Wortwechsel zu entfernen, verwenden Sie `/undo`
  im Web-Chat oder in der CLI.
- API: `GET /api/receipts`, `GET /api/runs/:id/receipt`, `GET /api/runs/:id/receipt/verify`.

Prüfen berechnet Hash und Signatur neu und prüft, ob die Audit-Kette intakt ist. Sie sehen nur Ihre
eigenen Belege; Admins sehen alle.

## Autonomiestufen

| Stufe | Bedeutung |
|---|---|
| 0 | Vor jedem Aufruf fragen, auch bei grünen Werkzeugen |
| 1 | Normales Verhalten (Ampel, Risiko, Freigabemodus). Standard. |
| 2 | Nur bei gefährlichen (rotes Risiko) Aufrufen fragen |
| 3 | Ohne Rückfrage ausführen, innerhalb des Budgets |

Ein Werkzeug steigt nach `autonomy.promoteAfter` fehlerfreien Aufrufen in Folge um eine Stufe
(Standard 10). Ein Aufruf ist fehlerfrei, wenn er gelungen ist, bei einer Rückfrage genehmigt wurde,
sein Lauf im Budget blieb und er nicht rückgängig gemacht wurde. Ein Werkzeugfehler senkt die Stufe
um eins. Ein Vorfall (Freigabe abgelehnt, Richtlinien-Verbot getroffen, Budget überschritten, Lauf
rückgängig gemacht) setzt sie auf 0. Die wirksame Stufe ist nie höher als `autonomy.maxLevel`
(Standard 2).

Modi (`autonomy.mode`):

- `off`: keine Erfolgsbilanz. Belege und Rückgängig funktionieren weiter.
- `track` (Standard): die Erfolgsbilanz wird geführt und angezeigt, Freigaben verhalten sich aber
  wie Stufe 1.
- `enforce`: die wirksame Stufe entscheidet, ob Mercury fragt.

Auf jeder Stufe blockiert ein Richtlinien-Verbot weiterhin, eine Richtlinien-Freigabepflicht fragt
weiterhin, und Budgets sowie die harten Verbote gelten weiterhin.

### Stufen und die Ampel

Im Modus `enforce` wirkt die Stufe zusammen mit der Ampel, die ein Werkzeug unter **Tools & MCP**
hat:

| Ampel | Stufe 0 | Stufe 1 | Stufe 2 | Stufe 3 |
|---|---|---|---|---|
| GRÜN | fragt | läuft | läuft | läuft |
| GELB | fragt | fragt | läuft, fragt wenn gefährlich | läuft |
| ROT | gesperrt | gesperrt | gesperrt | gesperrt |

Ein GRÜNES Werkzeug läuft schon auf Stufe 1 ohne Rückfrage; für ein GRÜNES Werkzeug ändert also
nur Stufe 0 etwas. Die Stufen 1, 2 und 3 unterscheiden sich nur bei GELBEN Werkzeugen. Ab Werk ist
jedes Werkzeug GRÜN außer dem Toolset `exec` und `delete_file` (ROT). Der Modus `enforce` hat
deshalb nur eine sichtbare Wirkung bei Werkzeugen, die auf Stufe 0 gefallen sind oder die ein
Admin GELB markiert hat. Soll sich ein Werkzeug den Weg aus den Rückfragen verdienen, markieren
Sie es GELB und schalten auf `enforce`.

Andere Einstellungen können auch auf Stufe 2 und 3 fragen oder erlauben: ein Host-Zugriff eines
Nicht-Admins, ein sensibler Aufruf, der auf nicht vertrauenswürdigen Inhalten beruht,
`tools.approvals.mode: deny` und eine Admin-Freigaberegel `deny`, `ask` oder `gate` behalten ihre
normale Wirkung. `tools.codeExecution.approval: allow` lässt code-ausführende Werkzeuge auf jeder
Stufe über 0 laufen; `ask` behält seine Rückfrage auf Stufe 2 und 3 nicht (wie bei einem GRÜNEN
Werkzeug). Soll ein code-ausführendes Werkzeug immer fragen, legen Sie es auf Stufe 1 fest.

### Den Modus enforce ausprobieren

1. `mercury autonomy mode enforce` (Admin).
2. `mercury autonomy pin <tool> 0` und Mercury bitten, das Werkzeug zu benutzen: Mercury fragt
   vorher, auch wenn das Werkzeug GRÜN ist.
3. `mercury autonomy pin <tool> 2` und wiederholen: ein GRÜNES oder GELBES Werkzeug läuft jetzt
   ohne Rückfrage (ein gefährlicher Aufruf fragt weiterhin).
4. Der Beleg jedes Laufs zeigt die angewendete Stufe und ob Mercury gefragt hat.
5. Zurück zum Normalzustand: `mercury autonomy reset <tool>` und `mercury autonomy mode track`.

Die CLI-Befehle `mode` und `pin` schreiben `config.yaml`; ein laufendes `mercury serve` übernimmt
sie nach einem Neustart. **Einstellungen -> Autonomie** in der Web-Oberfläche und die API ändern
sie sofort.

Dieselben Prüfungen (Stufe 0 fragt, Stufe 2 läuft ohne Rückfrage, ein GELBES Werkzeug fragt auf
Stufe 1, der Beleg zeigt die Stufe) wurden am 2026-12-18 auf einer Live-Installation mit einem
echten Modell durchgeführt; die Lauf- und Beleg-IDs stehen in STATUS.md.

- Web-Oberfläche: **Einstellungen -> Autonomie** zeigt den Modus und jedes Werkzeug mit seiner
  Stufe. Admins können den Modus umschalten, ein Werkzeug auf eine Stufe festlegen und ein Werkzeug
  zurücksetzen.
- CLI: `mercury autonomy list`, `mercury autonomy mode enforce`, `mercury autonomy pin <tool> <level>`,
  `mercury autonomy reset <tool>`.
- API: `GET /api/autonomy`, `PUT /api/autonomy/mode`, `PUT /api/autonomy/tools/:tool` (Admin).

## Rückgängig

Bevor ein Datei-Werkzeug (`write_file`, `edit_file`, `delete_file`, `move_file`, `multi_edit`,
`notebook_edit`, `document_write`, `apply_patch`) eine Datei im Arbeitsbereich des Laufs ändert, hebt Mercury den
alten Inhalt unter `<dataDir>/undo/<runId>/` auf. Rückgängig stellt den alten Inhalt wieder her,
jüngste Änderung zuerst.

- Wurde eine Datei nach dem Lauf erneut geändert, wird sie als Konflikt gemeldet und nicht
  angefasst. Mit Erzwingen (`mercury undo <runId> --force`, **Trotzdem überschreiben** in der
  Web-Oberfläche, `/undo <id> force`) wird sie trotzdem wiederhergestellt.
- Shell-Befehle, Web-Anfragen, Nachrichten, Gedächtnis, Zeitpläne, Skills und MCP-Werkzeuge lassen
  sich nicht rückgängig machen; der Beleg kennzeichnet sie als nicht umkehrbar.
- Alte Inhalte werden `autonomy.undoRetentionDays` Tage aufbewahrt (Standard 14).
- Ein rückgängig gemachter Lauf zählt als Vorfall für die Werkzeuge, die er benutzt hat.

CLI: `mercury undo <runId> [--force]`. API: `POST /api/runs/:id/undo`.
