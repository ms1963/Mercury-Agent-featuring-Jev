---
name: morning-briefing
description: A daily digest aggregating your top priorities, pending items and today's meeting prep. Fulfilled deterministically by the companion.
metadata:
  version: 2
  author: mercury
  tags:
    - proactive
    - briefing
  proactive: true
  kind: briefing.morning
  deterministic: true
---

# Morning briefing

Produce a concise morning briefing: aggregate the most important proactive items the companion produced recently, list pending items, and include today's meeting prep from the calendar. This skill is deterministic — the companion assembles it from real recent items, not a model guess. Keep it short and skimmable.

## Output format

```
Good morning. Here's your briefing for <date>.

Top items:
- <most important recent proactive items>

Pending:
- <open/pending items>

Today's meetings:
- <time> — <title>
```

Keep each section to a few lines; omit a section if it has nothing.

## Gotchas

- Aggregate only real items the companion already produced and real calendar events. Never invent entries.
- Keep it skimmable — short bullets, no long prose.
- If there is nothing to report in a section, drop that section rather than padding it.
