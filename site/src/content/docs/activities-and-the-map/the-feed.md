---
title: The feed
description: The list of activities on the first tab, the card on top of it, and what each card carries.
sidebar:
  order: 2
claims:
  - says: The feed lists activities newest first, loads more as you scroll, and syncs when you pull down.
    proof: src/features/home/components/FeedScreen.tsx
  - says: A card shows a map picture, the sport, name and date, then distance, moving time and elevation, a bar of time in zones, then average pace for a run, walk, hike or swim, and load, average heart rate and average power.
    proof: src/features/activity/components/ActivityCard.tsx
  - says: Holding a card opens a menu with details, share, edit card stats, map style, 3D terrain and reset.
    proof: src/features/activity/components/ActivityCardContextMenu.tsx
  - says: The summary card shows one main figure with a sparkline and up to four smaller ones, chosen in Settings.
    proof: src/features/settings/stores/summaryCardPreferences.ts
  - says: A library with no fitness source leads with the week's time, the week's activity count and weight, with no line, and the card is hidden when the library is empty too.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/summary_card_choice.rs
  - says: An activity with no GPS gets a compact card with no map, and a strength session gets a muscle card.
    proof: src/features/activity/components/ActivityCard.tsx
---

The **{{label navigation.feed}}** tab is where Veloq opens. Newest first, as far back as you have synced.

{{walk tab-feed}}

## The list

Scroll and older activities load in. Pull down and Veloq syncs. The record button gets out of the way as you scroll down and comes back when you scroll up.

## The summary card

At the top sits a card with one main figure and a line that you can drag a finger along. The small button at its top right shows the period, 1W, 1M, 3M, 6M or 1Y. Tap it to step to the next, and 1Y goes back to 1W. It opens on 1M. Under the card's line are up to four smaller figures. Tap one and its chart opens. Which figures show is yours to pick in **{{label settings.summaryCard}}**, under Settings. <!-- figure: the period list in TIME_RANGES, shared/app/constants.ts -->

{{walk settings-summary-card}}

If none of your sources carries heart rate variability, resting heart rate or weight, those figures are left out rather than shown empty.

A library with no fitness source has nothing to plot, so the card leads with the week's time, in hours and minutes, with the week's activity count and your weight beside it, and no line. A week with no activity reads 0 min. With no fitness and nothing in the library, the card is hidden. Pick a main figure of your own in **{{label settings.summaryCard}}** and that choice stands.

## A card

Each activity is one card:

- a picture of the track, or nothing when there is no GPS and a smaller card instead;
- the sport, the name and the date, and the source's name when it did not come from intervals.icu;
- distance, moving time and elevation. A figure that is zero is left out;
- a bar of the time you spent in each zone, up to seven, by power where the sport has it and by heart rate otherwise;
- average pace first for a run, walk, hike or swim, then load, average heart rate and average power.

Two chips can sit on a card. One says you set a record on a route, or how far behind your best you were. The other says a section on it is a record or an improvement. Tap either to open that part of the activity.

A strength session gets a card of muscles worked in place of a map. A download that failed says so on the card, with a retry.

## Hold a card

Holding a card opens a menu: view details, share, edit the card's stats, choose a map style for that one activity, switch 3D terrain, and reset it all to the default. Share is there only when intervals.icu named the activity, and what it shares is that page's link.

## The first launch

With nothing in the library the feed says what it is waiting for: the first download, a sign-in, a paused sync, or that there is nothing yet. Each of those has a button for the next step.

## What the feed does not have

There is no calendar on the feed. Today's planned workout is on the first page of Insights, and the year's calendar is on Fitness. There is no totals row either, only a count while you are filtering. See [finding an activity](../finding-an-activity/).
