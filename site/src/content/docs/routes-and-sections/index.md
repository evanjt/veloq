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

A **route** is a whole outing you have done more than once, like the Sunday loop. A **section** is a stretch of road inside your outings that you keep crossing, like the hill on the way out of town. Routes answer "how did this activity compare?". Sections answer "how did I go up that hill, every time?".

Both are worked out on your phone, from tracks you already have. Nothing is sent anywhere to find them.

## Start here

- [In five minutes](in-five-minutes/): what you will see, and what to tap.
- [Reading a section](reading-a-section/): the times, the record, the trend.
- [Fixing a section](fixing-a-section/): rename, trim, merge, switch off.
- [When a section or route changes](when-a-section-changes/): why a line moves, splits, merges or leaves, and how to read it.
- [Following a route](following-a-route/): riding a saved route with the phone keeping score.

## The detail

For when you want the method and the numbers.

- [How sections are found](advanced/how-sections-are-found/)
- [How routes are matched](advanced/how-routes-are-matched/)
- [When a time is a record](advanced/when-a-time-is-a-record/)
- [Tuning](advanced/tuning/)
- [Constants](advanced/constants/)
