---
name: calendar-day-ahead
description: A summary of your calendar events for today and tomorrow. Fulfilled deterministically by the companion from the configured calendar adapter.
metadata:
  version: 1
  author: mercury
  tags:
    - proactive
    - calendar
  proactive: true
  kind: calendar.dayahead
  deterministic: true
  requiresPlatform: calendar
---

Summarise the user's calendar events for today and tomorrow (title, time, location if present). If there are no events, say so briefly.
