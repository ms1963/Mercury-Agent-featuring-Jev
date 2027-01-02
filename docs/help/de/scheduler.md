# Planer

Planen Sie wiederkehrende oder einmalige Agenten-Aufgaben mit natürlicher Sprache oder Cron:

```
mercury schedule add --when "every weekday at 9am" Summarise my inbox
mercury schedule add --when "0 */6 * * *" Check the build status
mercury schedule add --when "in 20 minutes" Remind me to stretch
mercury schedule add --when "once at 13:00" Send the daily report
mercury schedule add --when "every hour starting with 11:00" Poll the queue
```
Unterstützte Formulierungen sind u. a.: `in 10 minutes`, `every 2 hours`, `every weekday at 9am`,
`daily/weekly/hourly`, `tomorrow at 8` und ein absolutes `at 2026-12-01 10:00`. Zwei reichhaltigere Formen:

- **Einmalig** — `once at 13:00`, `once tomorrow at 9am`, `once 2026-12-01 10:00`. Läuft genau einmal
  zu dieser Zeit (eine heute bereits vergangene Zeit rückt auf morgen).
- **Verankertes Intervall** — `every hour starting with 11:00`, `every 2 hours starting at 9am`. Der erste
  Lauf fällt auf die Startzeit, und jede Wiederholung behält diese Phase bei (so feuert
  `every hour starting with 11:00` zu jeder vollen Stunde, nicht mit einem driftenden Versatz).

Ergebnisse werden an die ursprüngliche Plattform geliefert (CLI-Log, Web, Telegram, …). Verwalten Sie sie mit
`mercury schedule list|edit|pause|resume|delete|run` oder dem Planer-Panel. Wenn eine Planung nicht
geparst werden kann, verwenden Sie einen Cron-Ausdruck mit 5 Feldern.

**Zeitzone.** Uhrzeiten und Daten zählen in der Zeitzone des Planers (`mercury timezone`). Eine Aufgabe kann ihre eigene
haben: Schreiben Sie sie hinter die Zeit, oder nehmen Sie `--timezone`. Namen haben die Form `Europe/Berlin`.

```
mercury schedule add --when "every day at 9am Asia/Tokyo" Weather in Tokyo
mercury schedule edit <id> --timezone America/New_York
mercury schedule edit <id> --timezone default      # zurück zur Zeitzone des Planers
```

Neun Uhr bleibt neun Uhr: Eine neue Zeitzone behält die Uhrzeit, und die Sommerzeit wird berücksichtigt. Im Gespräch
sagen Sie es einfach: „jeden Tag um 9 Uhr Tokioter Zeit".

**Eine bestehende Planung bearbeiten** — Aufgabe, Zeitpunkt, Name, Zustellung oder Wiederholungslimit
ändern, ohne sie neu anzulegen. Geben Sie eine beliebige Teilmenge der Felder an (mindestens eines ist
erforderlich); eine Änderung von `--when` berechnet den nächsten Lauf neu:

```
mercury schedule edit <id> --when "every 3 hours" --name "AI News" --task "Summarise top AI headlines"
mercury schedule edit <id> --deliver telegram:123456 --max-retries 5
```

Klicken Sie im Planer-Panel bei einer Zeile auf **Edit**, um einen Inline-Editor zu öffnen
(Name / Wann / Zeitzone / Aufgabe vorausgefüllt), ändern Sie das Gewünschte und drücken Sie **Save**.
