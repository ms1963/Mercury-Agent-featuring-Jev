---
name: movie-recommendations
description: Upcoming or recent movie recommendations per favourite genre. Runs once per genre in your profile's movieGenres.
metadata:
  version: 1
  author: mercury
  tags:
    - proactive
    - movies
  proactive: true
  kind: movies.recommendations
  trigger:
    profileField: movieGenres
---

Using web search, recommend upcoming or recently released {{value}} movies worth watching. For each: title, release date, and one sentence on why it fits the "{{value}}" genre. End with a "Sources:" list of the URLs you used.
