---
name: product-offers
description: Price and offer monitoring for products you watch. Runs once per product in your profile's watchedProducts.
metadata:
  version: 1
  author: mercury
  tags:
    - proactive
    - shopping
  proactive: true
  kind: product.offer
  trigger:
    profileField: watchedProducts
---

Using web search, check current prices and notable offers/deals for the product "{{value}}". Report the best current price you can find and whether it looks like a good deal. End with a "Sources:" list of the URLs you used.
