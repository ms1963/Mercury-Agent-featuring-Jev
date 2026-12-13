---
name: stocks-watch
description: Latest price move and notable news for stocks you follow. Runs once per ticker in your profile's stocks.
metadata:
  version: 1
  author: mercury
  tags:
    - proactive
    - finance
  proactive: true
  kind: stocks.update
  trigger:
    profileField: stocks
---

Using web search, report for the stock "{{value}}": (a) the latest price and the move over the last trading day (percent), and (b) the most important recent news that could affect it. Keep it concise. End with a "Sources:" list of the URLs you used.
