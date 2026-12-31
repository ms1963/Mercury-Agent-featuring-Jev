# Proactive work

Mercury can start on its own: it looks for news about your interests, prepares your day, watches urgent mail, and
writes only when something matters. All of this is off until an administrator switches it on.

## Switch it on

```
mercury config set proactive.enabled true
mercury config set proactive.daemon.enabled true
```

or in the panel **Proactive**. The first setting allows proactive work, the second lets it run by itself every
`proactive.daemon.intervalMinutes` (15). With only the first one, start a round with **Run companion now** or
`mercury proactive daemon`. Restart Mercury after changing the configuration in a terminal.

## Tell Mercury what matters

The file `user-profile.json` in the data folder holds it. An example is in `docs/user-profile.example.json`.

| Part | Who writes it | Content |
|---|---|---|
| `expectations` | you | sentences such as "Warn me about urgent mail" |
| `preferences` | you | `favouriteTeams`, `interests`, `movieGenres`, `watchedProducts`, `stocks`, `trips`, `locale`, `timezone`, `notify` |
| `learned` | Mercury | what it noticed in conversations. It never changes the other two parts |

`mercury user-profile show` or `/profile` shows it, `/reflect` learns from the last conversations at once. Mercury
also learns while proactive work is off; `profile.learnFromReflection` switches that off. Only you can read the
file, and the log shows numbers instead of its content.

## What it does

| Skill | Needs |
|---|---|
| news about teams, interests, stocks, products, movies, trips | the matching preference |
| your meetings of today | the calendar file |
| urgent mail | a mail account, see `mercury help gateway` |
| morning briefing | nothing. It joins the most important points; `/briefing` writes one at once |

Switch one off with `proactive.skills.<name>` set to `false`. One round runs at most `proactive.daemon.maxPerRun` (4)
of them. The results stand in the panel **Companion** beside the chat: keep, dismiss or send to the chat. To get them
elsewhere, set `proactive.delivery` or `notify` in the profile.

**Calendar.** Mercury reads `calendar.json` in the data folder, or the file in `proactive.calendar.file`: a list of
events, each with `title` and `start`, and if you like `end`, `location`, `attendees` and `notes`. It is only read.

**No repeats.** A subject is looked up again after 20 hours at the earliest (`proactive.dedup.rerunHours`), and news
already sent in the last 30 days (`proactive.dedup.windowDays`) is left out.

## React to events

Other programs can send events with `POST /api/proactive/events`, and mail can be one. Rules give each event a
priority. From `proactive.interruptThreshold` on Mercury tells you at once; the rest goes into a digest at the time in
`proactive.digestCron`.

```
mercury proactive rules          the rules
mercury proactive events         the last events
mercury proactive digest         what waits for the digest
mercury proactive flush          send the digest now
mercury proactive poll           ask the sources now
mercury proactive briefing       the morning briefing
```

## Your own skills

The panel **Proactive** has a form for them, and the button "Derive skills from my preferences" lets Mercury suggest
some. The format is in the developer guide, `docs/DEVELOPER_GUIDE.md`, "Proactive skills".
