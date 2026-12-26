---
title: Making the screens yours
description: Which blocks each screen shows, in what order, and how to change it.
sidebar:
  order: 8
claims:
  - says: Edit screens turns blocks on or off and moves them up or down, and Done saves, Cancel leaves and Reset to default restores.
    proof: src/features/settings/screens/EditLayoutSheet.tsx
  - says: The screens that can be edited are section, route, fitness, activity, the feed card and insights.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/screen_layout.rs
  - says: On the activity screen the charts are always shown, and zones and stat cards can be switched on or off but their order does not change.
    proof: src/features/activity/components/ActivityChartsSection.tsx
  - says: On the feed card the duration is always shown.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/screen_layout.rs
---

Not everyone wants the same screen. A swimmer has no use for a power lane, and a runner does not need cadence on every feed card. Most screens let you choose what they show.

## Edit screens

Open Settings, then **{{label layout.editScreens}}**. Pick a screen, then switch its blocks on or off and move them up or down. **{{label common.done}}** saves, **{{label common.cancel}}** leaves it as it was, and **{{label layout.reset}}** puts it back.

{{walk settings-edit-screens}}

{{walk tab-settings}}

You can also reach it from the screen itself: the feed card's hold menu, a note at the foot of the charts saying how many blocks are hidden, and the section, route, fitness and activity screens each have a way in, the activity's in its header menu.

What can be edited:

- **Section** and **route** pages: their blocks. A section's performance block always shows.
- **Fitness**: its blocks.
- **Activity**: the charts always show. Zones and the stat cards can be switched on or off, but their order does not change. Thirteen chart lanes are off until you choose them, and their order does change.
- **Feed card**: distance, duration and elevation. Duration always shows.
- **Insights**: which categories appear. They can be hidden but not reordered.

A category that carries a sport (records, trends, routes, efficiency trends, stale records and section changes) opens a page with a Sports section. It has one switch for each sport family in your library, all on to begin with. Turning a family off drops its rows from that category, and from the Insights widget. A library with one family shows no switches.

## The summary card

The card at the top of the feed has its own page, **{{label settings.summaryCard}}**: whether to show it, whether to show its sparkline, and which figures it carries. See [the feed](../the-feed/).
