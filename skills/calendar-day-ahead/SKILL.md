---
name: calendar-day-ahead
description: A summary of your calendar events for today and tomorrow. Fulfilled deterministically by the companion from the configured calendar adapter.
metadata:
  version: 2
  author: mercury
  tags:
    - proactive
    - calendar
  proactive: true
  kind: calendar.dayahead
  deterministic: true
  requiresPlatform: calendar
---

# Calendar: day ahead

Summarise the user's calendar events for today and tomorrow from the configured calendar adapter. This skill is deterministic — the companion fills it from real calendar data, not a model guess.

## Output format

```
Today (<date>):
- <time> — <title> — <location if present>

Tomorrow (<date>):
- <time> — <title> — <location if present>
```

If there are no events, say so briefly (e.g. "No events today or tomorrow.").

## Gotchas

- Use only events from the calendar adapter. Never invent or infer meetings.
- Keep ordering chronological; show location only when present.
- All-day events have no time — label them "all day".
