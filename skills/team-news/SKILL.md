---
name: team-news
description: Favourite-team news, next fixture and most recent result. Runs once per team in your profile's favouriteTeams.
metadata:
  version: 1
  author: mercury
  tags:
    - proactive
    - sports
  proactive: true
  kind: team.news
  trigger:
    profileField: favouriteTeams
---

Using web/news search, report for the sports team "{{value}}": (a) the most important news from the last few days, (b) the next scheduled fixture with date and opponent, and (c) the most recent result. Keep it concise (a short paragraph per item). End with a "Sources:" list of the URLs you used.
