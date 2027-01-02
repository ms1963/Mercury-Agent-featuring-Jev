# Scheduler

Schedule recurring or one-off agent tasks with natural language or cron:

```
mercury schedule add --when "every weekday at 9am" Summarise my inbox
mercury schedule add --when "0 */6 * * *" Check the build status
mercury schedule add --when "in 20 minutes" Remind me to stretch
mercury schedule add --when "once at 13:00" Send the daily report
mercury schedule add --when "every hour starting with 11:00" Poll the queue
```
Supported phrasings include: `in 10 minutes`, `every 2 hours`, `every weekday at 9am`,
`daily/weekly/hourly`, `tomorrow at 8`, and an absolute `at 2026-12-01 10:00`. Two richer forms:

- **One-shot** — `once at 13:00`, `once tomorrow at 9am`, `once 2026-12-01 10:00`. Runs exactly once
  at that time (a time already past today rolls to tomorrow).
- **Anchored interval** — `every hour starting with 11:00`, `every 2 hours starting at 9am`. The first
  run lands on the start time and every repeat keeps that phase (so `every hour starting with 11:00`
  fires at :00 each hour, not at a drifting offset).

Results are delivered to the originating platform (CLI log, web, Telegram, …). Manage with
`mercury schedule list|edit|pause|resume|delete|run` or the Scheduler panel. If a schedule cannot be
parsed, use a 5-field cron expression.

**Time zone.** Times of day and dates count in the time zone of the scheduler (`mercury timezone`). A task can have its
own: write it behind the time, or use `--timezone`. Names have the form `Europe/Berlin`.

```
mercury schedule add --when "every day at 9am Asia/Tokyo" Weather in Tokyo
mercury schedule edit <id> --timezone America/New_York
mercury schedule edit <id> --timezone default      # back to the time zone of the scheduler
```

Nine o'clock stays nine o'clock: a new time zone keeps the time of day, and summer time is taken into account. In a
conversation just say it: "every day at 9 Tokyo time".

**Edit an existing schedule** — change the task, the time, the name, delivery or retry limit without
recreating it. Pass any subset of the fields (at least one is required); changing `--when` recomputes
the next run:

```
mercury schedule edit <id> --when "every 3 hours" --name "AI News" --task "Summarise top AI headlines"
mercury schedule edit <id> --deliver telegram:123456 --max-retries 5
```

In the Scheduler panel, click **Edit** on a row to open an inline editor (Name / When / Time zone / Task prefilled),
change what you need and press **Save**.
