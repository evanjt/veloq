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
  - says: The Climb control on Sections offers one measure at a time, total climb or average grade, and choosing the other clears the band set.
    proof: src/features/routes/components/NarrowingPanel.tsx
  - says: A section's total climb is the figure its row prints, the loss of a descent, the gain of a climb, and none under the least the row prints.
    proof: modules/veloqrs/rust/veloqrs/src/sections/mod.rs#shown_elevation
  - says: A route's climb is the climb of its representative activity, and a route whose activity is under a kilometre has no climb per kilometre.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/routes_screen.rs
  - says: A section or route with no figure for the measure chosen is left out while a band of that measure is set.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/routes_screen.rs
  - says: Sections and routes share one narrowing panel, opened from the filters button on each list.
    proof: src/features/routes/components/NarrowingPanel.tsx
  - says: With the panel shut, each set filter is a chip that removes only itself, and clear all appears once two are set.
    proof: src/features/routes/components/CatalogueListHeader.tsx
  - says: Within keeps the sections and routes within 5, 10, 25 or 50 km of you, and asks for your location first.
    proof: src/features/routes/lib/routesScreenQuery.ts#WITHIN_KM_STEPS
---

Open **{{label settings.routesAndSections}}** in Settings to see what Veloq has found. Everything on this page comes from activities you have already synced.

{{walk settings-routes-and-sections}}

## Routes

A route is a group of activities that took the same path. A pair of activities joins the same route when they overlap by at least {{fact matching.minMatchPercent}} percent, are within {{fact matching.lengthDifferencePercent}} percent of each other in length, and are each at least {{fact matching.minRouteMetres}} metres long. Direction does not matter. The Sunday loop ridden clockwise and back the other way is one route.

The **{{label narrow.climb}}** button narrows the list by climb, one measure at a time. **{{label narrow.climbTotal}}** keeps the routes whose representative activity climbed within the band, in metres, or feet on imperial units. **{{label narrow.climbPerKm}}** keeps those whose climb divided by that activity's length falls within it, in metres per kilometre, or feet per mile on imperial units. An activity under a kilometre has no per-kilometre figure, so its route is left out while that band is set. A route with no climb is left out whenever a climb band is set. Choosing the other measure clears the band you had set.

Tap **{{label routes.filters}}** to open the narrowing panel. The **Within** buttons, from five to fifty kilometres, keep the routes within the distance you pick from where you are. They need your location, and until you allow it the panel asks for one. **{{label narrow.usualTime}}** keeps the routes you usually ride in a band of time. **{{label narrow.months}}** keeps the routes you ride in the months you pick, any combination of the twelve. **{{label narrow.length}}** keeps routes in a band of length. Climb, length, usual time and months open one at a time.

With the panel shut, each set filter shows as a chip above the list. Tap a chip's cross to remove only that filter. **{{label narrow.clearAll}}** removes them all once two or more are set.

{{walk insights-routes}}

## Sections

A section is a piece of road that several of your activities share. Veloq needs several visits to a stretch before it calls it a section. The shorter the stretch, the more visits it needs, from {{fact sections.visitTiers.visits4}} for a long one to {{fact sections.visitTiers.visits1}} for a short one, and a library of more than {{fact sections.visitTiers.libraryOver}} activities needs {{fact sections.visitTiers.libraryExtra}} more. The table is in [how sections are found](../advanced/how-sections-are-found/).

Each section keeps one real trace: the line one of your own activities took. It is never an average of several activities.

The **{{label narrow.climb}}** button narrows the list by climb, one measure at a time. **{{label narrow.climbTotal}}** uses the figure each row prints: the climb of a section that climbs, the descent of one that descends, and the larger of the two for one that does neither. It is in metres, or feet on imperial units. **{{label narrow.climbGrade}}** uses the section's average slope in per cent, signed, so a descent has a negative grade. A section with no figure for the measure you chose is left out while a band of it is set, and choosing the other measure clears the band you had set. Metric or imperial units follow the setting in [display, units and language](../../activities-and-the-map/display-units-and-language/).

Tap **{{label routes.filters}}** to open the same narrowing panel the routes list uses. The **Within** buttons, from five to fifty kilometres, keep the sections within the distance you pick from where you are, and need your location. **{{label narrow.faster}}** and **{{label narrow.slower}}** keep the sections whose last 3 outings moved that way by more than the section's own scatter, once it has six outings. Only one of the two can be set. The note under them reads: {{label narrow.trendNote}}. **{{label narrow.kindAll}}**, **{{label narrow.kindClimbs}}** and **{{label narrow.kindDescents}}** keep every section, only those that climb, or only those that descend. **{{label narrow.lastDone}}** keeps the sections you have done in the last 7, 30, 90 or 365 days. Climb, length and last done open one at a time.

With the panel shut, each set filter shows as a chip above the list. Tap a chip's cross to remove only that filter. **{{label narrow.clearAll}}** removes them all once two or more are set.

{{walk insights-sections}}

## Two things worth doing first

1. Open a section you ride often and look at its best efforts. That is the quickest way to see what the page is for.
2. Give it a name you will recognise. Rename is on the section's page.

## When it looks wrong

A section that is too long, too short or has swallowed a car park can be fixed by hand. See [fixing a section](../fixing-a-section/). If the whole map looks off, the settings are the place to start, and [tuning](../advanced/tuning/) says what each one does.

If you switch route matching off in Settings, Veloq stops grouping activities. What it already found stays where it is.
