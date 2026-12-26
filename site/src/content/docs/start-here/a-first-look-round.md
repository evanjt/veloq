---
title: A first look round
description: The five tabs, what lives on each, and where the settings are.
sidebar:
  order: 4
claims:
  - says: The app has five tabs, Feed, Map, Fitness, Insights and Settings.
    proof: src/shared/ui/BottomTabBar.tsx
  - says: The feed lists activities newest first and can be searched by name and filtered.
    proof: src/features/home/components/FeedScreen.tsx
  - says: The map shows every activity on one map.
    proof: src/features/maps/screens/MapScreen.tsx
  - says: The Fitness tab has four pages, Fitness, Calendar, Performance and Trends.
    proof: src/features/fitness/screens/FitnessScreen.tsx
  - says: With no intervals.icu and no wellness source, the Fitness tab opens on Calendar.
    proof: src/shared/app/fitnessEntry.ts
  - says: Insights cards are chosen by rules on the phone.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/insights/rank.rs#rank
  - says: Settings groups its rows under Appearance, Data and recording, and Library and backup, with the app tour under About.
    proof: src/features/settings/screens/SettingsTabScreen.tsx
---

Whichever way you came in, you land on the same five tabs along the bottom. Here is what is on each. None of it needs a tour guide, but it saves some tapping.

## {{label navigation.feed}}

{{walk tab-feed}}

Your activities, newest first, each as a card with its map, distance, time and a bar showing how long you spent in each zone. Pull down to sync, type in the search field to find one by name, and open the filters to narrow by date, distance, duration, sport or label. Tap a card to open the activity. Hold it for a menu.

## {{label navigation.map}}

{{walk tab-map}}

Every activity on one map. Dots cluster when they are close, and tracks draw as you zoom in. The map is where the heatmap lives, and where sections show up once Veloq has found some. See [maps and charts](../../maps-and-charts/).

## {{label navigation.fitness}}

{{walk tab-fitness}}

Four pages you swipe between: **Fitness** (fitness and fatigue over time), **Calendar**, **Performance** (your best efforts at each duration) and **Trends**. See [fitness science](../../fitness/). A library with neither an intervals.icu account nor a wellness source opens on **Calendar**, which needs neither.

## {{label navigation.insights}}

{{walk tab-insights}}

A short list of things worth knowing, chosen by rules running on your phone: a new record on a section, a fitness milestone, this week against last. There are also lists of your routes and sections. See [routes and sections](../../routes-and-sections/).

## {{label navigation.settings}}

{{walk tab-settings}}

The rows are grouped by purpose: **{{label settings.groupShows}}**, **{{label settings.groupCollects}}** and **{{label settings.groupKeeps}}**, which holds routes and sections, backup, linked computers and import. Your account is the top row. Near the bottom, **{{label settings.appTour}}** replays a short tour of the app, and **{{label settings.releaseNotes}}** shows what changed.

## Where to go from here

- Pick one section you ride or run often, and open its page.
- Turn on [backup](../../data/) before you need it.
- Come back to the [ways in](../ways-in/) when you want to add a source.
