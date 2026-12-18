---
title: Routes and sections
description: How Veloq finds the roads you ride again and again, and what it does with them.
sidebar:
  order: 1
claims:
  - says: Routes and sections are found on the phone, from the GPS tracks already in your library.
    proof: modules/veloqrs/rust/tracematch/src/sections/mod.rs
  - says: A route groups whole activities that follow the same path.
    proof: modules/veloqrs/rust/tracematch/src/grouping.rs
---

You ride the same roads. Veloq notices.

A **route** is a whole outing you have done more than once, like the Sunday loop. A **section** is a stretch of road inside your outings that you keep crossing, like the hill on the way out of town. Routes answer "how did this ride compare?". Sections answer "how did I go up that hill, every time?".

Both are worked out on your phone, from tracks you already have. Nothing is sent anywhere to find them.

## Start here

- [In five minutes](/routes-and-sections/in-five-minutes/): what you will see, and what to tap.
- [Reading a section](/routes-and-sections/reading-a-section/): the times, the record, the trend.
- [Fixing a section](/routes-and-sections/fixing-a-section/): rename, trim, merge, switch off.
- [Following a route](/routes-and-sections/following-a-route/): riding a saved route with the phone keeping score.

## The detail

For when you want the method and the numbers.

- [How sections are found](/routes-and-sections/advanced/how-sections-are-found/)
- [How routes are matched](/routes-and-sections/advanced/how-routes-are-matched/)
- [When a time is a record](/routes-and-sections/advanced/when-a-time-is-a-record/)
- [Tuning](/routes-and-sections/advanced/tuning/)
- [Constants](/routes-and-sections/advanced/constants/)
