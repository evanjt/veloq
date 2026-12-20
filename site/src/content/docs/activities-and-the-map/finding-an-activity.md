---
title: Finding an activity
description: Searching by name, narrowing by date, distance, duration, climb, sport and label, and what to do when nothing matches.
sidebar:
  order: 3
claims:
  - says: The search field looks through the whole library on the phone, matching the name or the sport, ignoring case, accents and surrounding spaces.
    proof: src/features/activity/lib/feedFilter.ts
  - says: The filter panel has Last 90 days, This year and Last year presets, and bars for date, distance, duration and climb.
    proof: src/features/activity/components/FeedFilterPanel.tsx
  - says: A bar with both handles on its ends is no filter.
    proof: src/features/activity/lib/feedFilter.ts
  - says: Filters of different kinds all have to hold, and chips of one kind are alternatives.
    proof: src/features/activity/lib/feedFilter.ts
  - says: When the phone's list runs out and a name or dates are set, the feed offers a search of intervals.icu.
    proof: src/features/activity/lib/remoteSearch.ts
---

Tap the search field at the top of the feed: it opens the filters and takes a name. Both work on the whole library on your phone, not just the part you have scrolled through.

{{walk tab-feed}}

## Search

The field matches an activity's name or its sport. Case, accents and stray spaces do not matter, so capitals still find a lower-case name. The sport counts too: a search for the open water type finds the swims. Focusing the field opens the filters. Submitting a name shuts them and keeps the name as a chip, and closing the search clears the name and shuts them.

## Filters

The panel stays pinned above the list while it is open.

{{walk feed-filter-panel}}

- **Sport chips**, such as ride, run, water, foot and strength.
- **Four buttons**, Date, Distance, Duration and Climb, two by two on a phone. Pressing one shows its bar underneath and hides any other, and pressing it again hides it. A button whose filter is set is highlighted. Each bar has two handles; leave both on its ends and it filters nothing. The date bar carries presets for the last 90 days, this year and last year.
- **Climb** offers a choice between Total and Per km (Per mile on imperial units) over one bar. Total is the metres climbed in all. Per km divides the climb by the distance in kilometres, so an activity shorter than a kilometre, or with no distance or no climb, has none and is left out while it is set. Both can be set, and they combine. The button is absent when no activity in the library has a climb, and the search of your intervals.icu account is not offered while a climb range is set.
- **Label chips**, most used first. See [editing an activity](../editing-an-activity/) for where labels come from.

Different kinds of filter add together: a run, and over ten kilometres, and last year. Chips of one kind are alternatives: two sports chosen shows either.

With the panel shut, each filter in force shows as a chip you can remove, with a count of what matched.

## Nothing found

The feed says which filters it was using and offers **{{label common.clearFilters}}**.

## When the phone does not have it

If the list is exhausted and you have typed a name or set a date range, **{{label feed.remote.offer}}** appears. It asks intervals.icu, shows what it finds under a heading of its own, and tapping one downloads it and opens it. This needs an intervals.icu account connected. intervals.icu limits how many a name search returns, and the app says when that happens.

The map has its own filters, described in [the map](../the-map/).
