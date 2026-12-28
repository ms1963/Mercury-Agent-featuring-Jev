---
name: morning-briefing
description: A short daily overview of the most important updates and their sources, today's meetings and what is still waiting. Mercury builds it without a model.
metadata:
  version: 3
  author: mercury
  tags:
    - proactive
    - briefing
  proactive: true
  kind: briefing.morning
  deterministic: true
---

# Morning briefing

Give the user a short overview of the day. Mercury builds this text itself from the updates the companion delivered and from the calendar. No model writes it, so nothing in it is guessed.

## Content

1. Top priorities: up to 3 updates with headline, subject and source. The highest priority comes first, then the newest.
2. Today's meetings with their preparation notes.
3. Pending items: further updates that are not among the top priorities. Left out when there are none.
4. Without a result: subjects for which nothing could be confirmed, and whether the web search did not work. Left out when there are none.

## Rules

- An earlier briefing is never listed as an item.
- A look-up without a result is never a priority.
- Changes to this file do not change the layout. The code is in `packages/core/src/proactive/briefing.ts`.
