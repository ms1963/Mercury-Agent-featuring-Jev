---
name: travel-prep
description: Weather, transit and advisories for your upcoming trips. Runs once per trip in your profile's trips.
metadata:
  version: 1
  author: mercury
  tags:
    - proactive
    - travel
  proactive: true
  kind: travel.prep
  trigger:
    profileField: trips
---

Using web search, prepare for an upcoming trip to "{{destination}}"{{dates}}. Cover: (a) the weather forecast for the travel dates, (b) getting from the airport/station to the city centre (transit options), and (c) any travel advisories or notable local events during the stay.{{notes}} Keep it concise and practical. End with a "Sources:" list of the URLs you used.
