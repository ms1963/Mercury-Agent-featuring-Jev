---
name: calendar-day-ahead
description: Your meetings of today with short preparation notes. Mercury builds it from the configured calendar, without a model.
metadata:
  version: 3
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

List today's meetings from the configured calendar with short preparation notes. Mercury builds this text itself from the calendar data. No model writes it, so nothing in it is guessed.

## Content

- One entry per meeting of today: time, title, and preparation notes taken from the location, attendees, notes and linked context of the event.
- Without meetings, the text is: No meetings on your calendar today.

## Rules

- Only events from the calendar are listed.
- Changes to this file do not change the layout. The code is in `packages/core/src/proactive/daemon.ts` and `calendar.ts`.
