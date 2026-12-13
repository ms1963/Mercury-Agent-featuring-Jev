---
name: interest-news
description: In-depth news on your interest topics. Runs once per topic in your profile's interests.
metadata:
  version: 1
  author: mercury
  tags:
    - proactive
    - news
  proactive: true
  kind: news.interest
  trigger:
    profileField: interests
---

Using web/news search, find the most important recent news on the topic "{{value}}". Pick the top 1-3 items. For EACH item, write AT LEAST 10 lines of explanation (what happened, why it matters, context, implications) followed by the source link(s) for that item. End with a "Sources:" list of the URLs you used.
