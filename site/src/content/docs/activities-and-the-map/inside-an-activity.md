---
title: Inside an activity
description: The map behind the sheet, the tabs on it, the stat cards, and where each figure comes from.
sidebar:
  order: 4
claims:
  - says: An activity opens as a map with a sheet that rests at Peek, Half or Full, and as one plain page when it has no track.
    proof: src/features/activity/components/ActivityDetailScreenContent.tsx
  - says: The tabs are Charts always, Exercises for strength, Lengths for pool swims, and Route and Sections for activities with GPS when route matching is on.
    proof: src/features/activity/components/ActivityDetailCard.tsx
  - says: Map layers on an activity holds the style, 3D, colour by gradient, and the heatmap, sections and routes around it.
    proof: src/features/maps/components/DetailMapLayers.tsx
  - says: Colour by gradient uses steps at 2, 5 and 10 percent, not a smooth ramp.
    proof: src/features/maps/lib/divergingStep.ts
  - says: The stat cards are load, power, heart rate, cadence, speed, new ground, energy and conditions, and a card whose stream is already drawn as a lane is left out.
    proof: src/features/activity/lib/statListLayout.ts
  - says: When critical speed moves, the pace card of that run or swim gives the step, as the power card does for an eFTP step.
    proof: src/features/activity/components/stats/useActivityStats.ts
  - says: The sections tab marks a section on the map on the first tap and opens it on the second.
    proof: src/features/activity/components/ActivitySectionsSection.tsx
  - says: A line at the foot names the source when it is not intervals.icu.
    proof: src/features/activity/components/ActivityProvenance.tsx
  - says: When the activity produced a notification, the charts tab shows, under the stat cards, the notification as it was sent and the figures it was judged on.
    proof: src/features/activity/components/ActivityNotificationClaim.tsx#ActivityNotificationClaim
---

Tap a card in the feed and the activity opens.

{{walk tab-feed}}

## The map and the sheet

The track is on the map, and over it is a sheet. The sheet rests at three heights, **{{label maps.sheetStop.peek}}**, half and full, so you can read the numbers and still see where you were. Drag it between them. An activity with no track, a gym session or a trainer ride, is one plain page.

{{walk activity-sheet}}

On a tablet, or a window wide enough, the sheet sits beside the map instead of over it.

## The map's buttons

**{{label maps.layers}}** holds what the map draws:

- the map style, light, dark or satellite;
- 3D terrain;
- **{{label maps.colorByGradient}}**, when the activity has altitude. It colours the track in steps: flat up to 2 percent, then 2 to 5, 5 to 10 and over 10, cool for downhill and warm for uphill; <!-- figure: the step edges in maps/lib/divergingStep.ts -->
- the **heatmap**, **sections** and **routes** around this activity. All three start off, and Veloq remembers your choice separately for activity, section and route maps.

{{walk activity-layers}}

Beside it are a button for the map full screen and a compass that appears when you turn or tilt the map. Tap a section or the matched route on the map and its tab opens, with the sheet lifted from the lowest height.

Whatever style, 3D or camera you leave an activity with is kept for that activity. Leave 3D after moving the camera and the feed picture is redrawn from it, with an undo.

## The tabs

- **{{label activityDetail.tabs.charts}}** is always there. See [reading the charts](../reading-the-charts/).
- **Exercises** is the first tab for a strength session.
- **Lengths** is for a pool swim: a table by stroke and every length.
- **{{label activityDetail.tabs.route}}** compares this activity with your others on the same route, or says there is no match yet.
- **{{label activityDetail.tabs.sections}}** has a card for every section the activity crosses, each with a small plot of your times. The top line counts records, faster and slower. Tap a card once to mark it on the map and again to open it. Swipe one away to remove it from this activity, with an undo.

The route and sections tabs appear for activities with GPS, and only with route matching on. See [routes and sections](../../routes-and-sections/).

## Why you got a notification

An activity that produced a notification shows, under the stat cards on its charts tab, **{{label activity.notificationClaim.title}}**. It holds the notification as it was sent and the figures it was judged on: your time on a section against the time to beat, or the watts of a threshold step. If the route match had not settled when the notification was sent, it says so. An activity that produced none shows nothing.

## Stat cards

Under the charts sit cards for training load, power, heart rate, cadence, speed or pace, new ground, energy and conditions. A card appears when the activity has the figure, and one is left out when its stream is already a lane in the chart. Tap a card for the sheet behind it: the maximum, the figures that sit beside it, and for heart rate the resting heart rate and variability of that day.

A run or swim that moved your critical speed shows the step on its pace card, in place of the maximum: **{{label statsScreen.criticalSpeed}}**, the pace it reached, and the seconds it moved the pace. A cycling activity's eFTP step appears the same way on its power card. A step that leaves the printed pace unchanged is not shown. A fall is shown as it is.

A few of them say where they came from:

- **Needs intervals.icu** stands where heart rate recovery, strain or weather would be, for an activity intervals.icu has not served.
- **New ground** is the share of the map squares you touched that no earlier activity had. See [new ground](../../maps-and-charts/advanced/new-ground/).

## Where it came from

A line at the foot says where the activity came from when it is not intervals.icu: recorded on this phone, imported from a file, from Health Connect or Apple Health, or filled in from your Garmin file.

If part of an activity could not be read, a notice says which part, the track or the streams.
