# Selbstständige Arbeit

Mercury kann von sich aus beginnen: Es sucht Neues zu Ihren Interessen, bereitet Ihren Tag vor, achtet auf dringende
E-Mails und schreibt nur, wenn etwas wichtig ist. Alles ist aus, bis ein Administrator es einschaltet.

## Einschalten

```
mercury config set proactive.enabled true
mercury config set proactive.daemon.enabled true
```

oder im Bereich **Proaktiv**. Die erste Einstellung erlaubt selbstständige Arbeit, die zweite lässt sie von allein
laufen, alle `proactive.daemon.intervalMinutes` (15) Minuten. Nur mit der ersten starten Sie einen Durchgang selbst, im
Bereich oder mit `mercury proactive daemon`. Nach einer Änderung im Terminal muss Mercury neu starten.

## Mercury sagen, was wichtig ist

Das steht in der Datei `user-profile.json` im Datenordner. Ein Beispiel ist `docs/user-profile.example.json`.

| Teil | Wer schreibt | Inhalt |
|---|---|---|
| `expectations` | Sie | Sätze wie „Warne mich vor dringenden E-Mails“ |
| `preferences` | Sie | `favouriteTeams`, `interests`, `movieGenres`, `watchedProducts`, `stocks`, `trips`, `locale`, `timezone`, `notify` |
| `learned` | Mercury | was es in Gesprächen bemerkt hat. Die beiden anderen Teile ändert es nie |

`mercury user-profile show` oder `/profile` zeigt das Profil, `/reflect` lernt sofort aus den letzten Gesprächen.
Mercury lernt auch, wenn die selbstständige Arbeit aus ist; `profile.learnFromReflection` schaltet das ab. Nur Sie
können die Datei lesen, und im Protokoll stehen Anzahlen statt Inhalte.

## Was es tut

| Skill | Braucht |
|---|---|
| Neues zu Mannschaften, Interessen, Aktien, Produkten, Filmen, Reisen | die passende Angabe im Profil |
| Ihre Termine von heute | die Kalenderdatei |
| dringende E-Mails | ein Postfach, siehe `mercury help gateway` |
| Morgenüberblick | nichts. Er fasst das Wichtigste zusammen; `/briefing` schreibt sofort einen |

Einen Skill schalten Sie mit `proactive.skills.<name>` auf `false` ab. Ein Durchgang führt höchstens
`proactive.daemon.maxPerRun` (4) davon aus. Die Ergebnisse stehen im Bereich **Begleiter** neben dem Chat: behalten,
verwerfen oder in den Chat senden. Für einen anderen Ort gibt es `proactive.delivery` oder `notify` im Profil.

**Kalender.** Mercury liest `calendar.json` im Datenordner oder die Datei aus `proactive.calendar.file`: eine Liste von
Terminen mit `title` und `start`, auf Wunsch mit `end`, `location`, `attendees` und `notes`. Es liest nur.

**Keine Wiederholungen.** Ein Thema wird frühestens nach 20 Stunden erneut gesucht (`proactive.dedup.rerunHours`), und
was in den letzten 30 Tagen schon kam (`proactive.dedup.windowDays`), wird weggelassen.

## Auf Ereignisse reagieren

Andere Programme können mit `POST /api/proactive/events` Ereignisse senden, auch E-Mails können welche sein. Regeln
geben jedem eine Wichtigkeit. Ab `proactive.interruptThreshold` meldet Mercury sich sofort; der Rest kommt zur Zeit in
`proactive.digestCron` in eine Zusammenfassung.

```
mercury proactive rules          die Regeln
mercury proactive events         die letzten Ereignisse
mercury proactive digest         was auf die Zusammenfassung wartet
mercury proactive flush          die Zusammenfassung jetzt senden
mercury proactive poll           die Quellen jetzt fragen
mercury proactive briefing       der Morgenüberblick
```

## Eigene Skills

Im Bereich **Proaktiv** gibt es dafür ein Formular, und Mercury kann aus Ihren Angaben welche vorschlagen. Das Format
steht im Entwicklerhandbuch, `docs/DEVELOPER_GUIDE.md`, Abschnitt „Proactive skills“.
