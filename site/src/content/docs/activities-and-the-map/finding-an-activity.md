---
title: Finding an activity
description: Searching by name, narrowing by date, distance, duration, sport and label, and what to do when nothing matches.
sidebar:
  order: 3
claims:
  - says: The search field looks through the whole library on the phone, matching the name or the sport, ignoring case, accents and surrounding spaces.
    proof: src/features/activity/lib/feedFilter.ts
  - says: The filter panel has Last 90 days, This year and Last year presets, and bars for date, distance and duration.
    proof: src/features/activity/components/FeedFilterPanel.tsx
  - says: A bar with both handles on its ends is no filter.
    proof: src/features/activity/lib/feedFilter.ts
  - says: Filters of different kinds all have to hold, and chips of one kind are alternatives.
    proof: src/features/activity/lib/feedFilter.ts
  - says: When the phone's list runs out and a name or dates are set, the feed offers a search of intervals.icu.
    proof: src/features/activity/lib/remoteSearch.ts
---

Type in the search field at the top of the feed, or open the filters with the button beside it. Both work on the whole library on your phone, not just the part you have scrolled through.

{{walk tab-feed}}

## Search

The field matches an activity's name or its sport. Case, accents and stray spaces do not matter, so capitals still find a lower-case name. The sport counts too: a search for the open water type finds the swims. Focusing the field opens the filters too.

## Filters

The panel stays pinned above the list while it is open.

- **Presets** for the last 90 days, this year and last year.
- **Three bars**, each with two handles, for the date, the distance and the duration. Leave a bar with both handles on its ends and it filters nothing.
- **Sport chips**, such as ride, run, water, foot and strength.
- **Label chips**, most used first. See [editing an activity](../editing-an-activity/) for where labels come from.

Different kinds of filter add together: a run, and over ten kilometres, and last year. Chips of one kind are alternatives: two sports chosen shows either.

With the panel shut, each filter in force shows as a chip you can remove, with a count of what matched.

## Nothing found

The feed says which filters it was using and offers **{{label common.clearFilters}}**.

## When the phone does not have it

If the list is exhausted and you have typed a name or set a date range, **{{label feed.remote.offer}}** appears. It asks intervals.icu, shows what it finds under a heading of its own, and tapping one downloads it and opens it. This needs an intervals.icu account connected. intervals.icu limits how many a name search returns, and the app says when that happens.

The map has its own filters, described in [the map](../the-map/).
