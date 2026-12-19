---
title: Routes and sections in five minutes
description: What routes and sections are, where they live in the app, and the two things worth doing first.
sidebar:
  order: 2
claims:
  - says: A route needs at least the minimum length, and its length must be close to the others in its group.
    proof: modules/veloqrs/rust/tracematch/src/grouping.rs#min_route_distance
  - says: A section needs at least the minimum number of visits, a shorter stretch needs more of them, and a large library needs one more.
    proof: modules/veloqrs/rust/tracematch/src/sections/unified.rs#required_visits_for_length
  - says: Detection runs on the phone, and settings let you switch route matching off.
    proof: src/i18n/locales/en-GB.json#routeMatchingOff
---

Open **{{label settings.routesAndSections}}** in Settings to see what Veloq has found. Everything on this page comes from activities you have already synced.

{{walk settings-routes-and-sections}}

## Routes

A route is a group of activities that took the same path. A pair of activities joins the same route when they overlap by at least {{fact matching.minMatchPercent}} percent, are within {{fact matching.lengthDifferencePercent}} percent of each other in length, and are each at least {{fact matching.minRouteMetres}} metres long. Direction does not matter. The Sunday loop ridden clockwise and back the other way is one route.

{{walk insights-routes}}

## Sections

A section is a piece of road that several of your activities share. Veloq needs several visits to a stretch before it calls it a section. The shorter the stretch, the more visits it needs, from {{fact sections.visitTiers.visits4}} for a long one to {{fact sections.visitTiers.visits1}} for a short one, and a library of more than {{fact sections.visitTiers.libraryOver}} activities needs {{fact sections.visitTiers.libraryExtra}} more. The table is in [how sections are found](../advanced/how-sections-are-found/).

Each section keeps one real trace: the line one of your own activities took. It is never an average of several activities.

{{walk insights-sections}}

## Two things worth doing first

1. Open a section you ride often and look at its best efforts. That is the quickest way to see what the page is for.
2. Give it a name you will recognise. Rename is on the section's page.

## When it looks wrong

A section that is too long, too short or has swallowed a car park can be fixed by hand. See [fixing a section](../fixing-a-section/). If the whole map looks off, the settings are the place to start, and [tuning](../advanced/tuning/) says what each one does.

If you switch route matching off in Settings, Veloq stops grouping activities. What it already found stays where it is.
