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
  - says: The overflow menu in the header holds Edit this screen once the charts have blocks to arrange, as the section, route and fitness screens do.
    proof: src/features/activity/components/ActivityOverflowMenu.tsx
  - says: The stat cards are load, power, heart rate, cadence, speed, new ground, energy and conditions, and a card whose stream is already drawn as a lane is left out.
    proof: src/features/activity/lib/statListLayout.ts
  - says: When critical speed moves, the pace card of that run or swim gives the step, as the power card does for an eFTP step.
    proof: src/features/activity/components/stats/useActivityStats.ts
  - says: The sections tab marks a section on the map on the first tap and opens it on the second.
    proof: src/features/activity/components/ActivitySectionsSection.tsx
  - says: A Where it is row at the foot of the first tab names the places that hold the activity, or the one that needs a look, and opens a list of every place with its status, what it gave and what can be done there.
    proof: src/features/activity/components/ActivityPlaces.tsx
  - says: intervals.icu reads as checked on the day its whole list last named the activity, uploaded on the day it read an upload back, and no longer there from the day the activity left its list.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/screens/places.rs#activity_places
  - says: Under the places the list shows a Changes group of what Veloq recorded about the activity, a day's repeats of one figure folded into the first value before and the last after, and says none have been recorded when it holds none.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/screens/places.rs#changes_read
  - says: When the activity produced a notification, the charts tab shows, under the stat cards, the notification as it was sent and the figures it was judged on.
    proof: src/features/activity/components/ActivityNotificationClaim.tsx#ActivityNotificationClaim
  - says: An activity recorded from a followed plan shows, on its charts tab, one row a step with what it planned and what was done, its time and the plain average in each target's measure, and a step after the end reads Not reached. An activity that kept no step log lists its paired entry's planned steps on their own, and its laps are never lined up with them.
    proof: src/features/activity/components/ActivityPlanSteps.tsx#ActivityPlanSteps
  - says: The Conditions card's temperature is the weather intervals.icu holds for the activity when it has one, and a device sensor reading names the device sensor instead.
    proof: src/features/activity/components/stats/useActivityStats.ts
  - says: The Conditions card's details list the range, strongest gust and direction from the weather series intervals.icu holds, each only when that series is held.
    proof: src/features/activity/components/stats/useActivityStats.ts
---

Tap a card in the feed and the activity opens.

{{walk tab-feed}}

## The map and the sheet

The track is on the map, and over it is a sheet. The sheet rests at three heights, **{{label maps.sheetStop.peek}}**, half and full, so you can read the numbers and still see where you were. Drag it between them. An activity with no track, a gym session or a trainer ride, is one plain page.

{{walk activity-sheet}}

On a tablet, or a window wide enough, the sheet sits beside the map instead of over it.

The three dots in the header hold the activity's actions. **{{label layout.editTitle}}** opens the editor for the charts, stat cards and zones, once the charts have blocks to arrange. See [making the screens yours](../making-the-screens-yours/).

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
- **{{label activityDetail.tabs.route}}** compares this activity with your others on the same route, or says there is no match yet. Under it, **{{label routeHistory.changesTitle}}** lists each change to a route that names this activity, such as joining a route or the route it was drawn from moving, with the match when it joined. A route that has since merged away still lists its changes. Tap one to open it in that route's history.
- **{{label activityDetail.tabs.sections}}** has a card for every section the activity crosses, each with a small plot of your times. The top line counts records, faster and slower, then says how many sections changed, that none did, or that it is still checking. Tap a card once to mark it on the map and again to open it. Swipe one away to remove it from this activity, with an undo. When a section's line was re-cut or its record moved around this activity, its card says so in one line under the plot. Tap the line to open that section's history at the entry. Below the cards, **{{label sectionHistory.changesTitle}}** keeps the changes with no card above them, such as a section that has since gone, with the reason and the record. It says where the activity was around the change, never that it caused it.

The route and sections tabs appear for activities with GPS, and only with route matching on. See [routes and sections](../../routes-and-sections/).

## Why you got a notification

An activity that produced a notification shows, under the stat cards on its charts tab, **{{label activity.notificationClaim.title}}**. It holds the notification as it was sent and the figures it was judged on: your time on a section against the time to beat, or the watts of a threshold step. If the route match had not settled when the notification was sent, it says so. An activity that produced none shows nothing.

## The plan it followed

An activity Veloq recorded while following a plan shows **{{label activityDetail.planSteps.title}}** on its charts tab, one row a step in the plan's order. **{{label activityDetail.planSteps.planned}}** is the step's time or distance and its target as the plan wrote it. **{{label activityDetail.planSteps.done}}** is how long the step lasted and the plain average of the stream in the target's measure: watts, heart rate or pace. A step the recording never got to reads **{{label activityDetail.planSteps.notReached}}**. Nothing is scored, ticked or coloured.

Only a recording that followed its steps knows where each one was. Any other activity that has a plan entry with steps shows a second **{{label activityDetail.planSteps.title}}** list of just the entry's planned steps, with each one's time or distance, and its laps stay in their own list. No row joins a step to a lap, even when the counts happen to match.

## Stat cards

Under the charts sit cards for training load, power, heart rate, cadence, speed or pace, new ground, energy and conditions. A card appears when the activity has the figure, and one is left out when its stream is already a lane in the chart. Tap a card for the sheet behind it: the maximum, the figures that sit beside it, and for heart rate the resting heart rate and variability of that day.

A run or swim that moved your critical speed shows the step on its pace card, in place of the maximum: **{{label statsScreen.criticalSpeed}}**, the pace it reached, and the seconds it moved the pace. A cycling activity's eFTP step appears the same way on its power card. A step that leaves the printed pace unchanged is not shown. A fall is shown as it is.

A few of them say where they came from:

- **Needs intervals.icu** stands where heart rate recovery, strain or weather would be, for an activity intervals.icu has not served.
- **New ground** is the share of the map squares you touched that no earlier activity had. See [new ground](../../maps-and-charts/advanced/new-ground/).
- **{{label activity.stats.conditions}}** gives the temperature from the weather intervals.icu holds for the activity, and the card names intervals.icu. Its details list the range of temperature and of feels like, the range of wind, the strongest gust and the direction the wind came from, as {{label activity.stats.temperatureRange}}, {{label activity.stats.feelsLikeRange}}, {{label activity.stats.windRange}}, {{label activity.stats.strongestGust}} and {{label activity.stats.windFrom}}, read from the weather series intervals.icu holds. A row appears only for a series held. A sensor reading is your device's, and the card names it **{{label activity.stats.deviceSensor}}**.

## Where it is

At the foot of the first tab, the charts or the exercises of a lift, sits one row: **{{label activity.places.title}}**. It reads **{{label activity.places.thisPhone}}** and every service that holds the activity, or the one thing worth a look, such as **{{label activity.places.status.notUploaded}}**.

{{walk activity-places-row}}

Tap it for the whole story.

{{walk activity-places-sheet}}

The list has one line per place, and each place claims only what Veloq saw:

- **{{label activity.places.onThisPhone}}** is your library. It says when the original file is kept, and when Veloq recorded the activity itself.
- **intervals.icu** is checked on the day its whole list last named the activity, uploaded on the day it read an upload back, or no longer there from the day Veloq noticed it left the list. A copy under another account says nothing about now.
- **Garmin** is read on the day Veloq read it. An activity intervals.icu got from Garmin says it came from Garmin, which is not the same as being in Garmin today.
- **{{label activity.places.watch.name}}** is a Garmin watch on a cable, read on the day Veloq read it, or on it now while it is plugged in. See [a Garmin watch on a cable](../../sources/garmin-watch-cable/).
- **Health Connect**, **Apple Health** and **{{label activity.places.files}}** say when they were read.

Under each place is what it gave, such as the map, the charts, the laps or the sets. A place that gave nothing is credited with nothing, so heart rate is named only when a source was recorded for it.

Below the places, **{{label activity.places.changes.title}}** lists what Veloq noticed change, newest first, each with its day and why. A figure that moved shows the old value and the new one, and says whether intervals.icu sent a new value, Veloq measured it again or a joined file gave a fuller record. A source the activity left says why the activity stayed. Several changes to one figure on one day show as one line. With nothing recorded, the group says **{{label activity.places.changes.none}}**, which is not a claim that nothing ever changed.

From the list you can open the activity on intervals.icu, upload or retry a recording Veloq made, connect Garmin, or unpair a lift. Any activity whose file Veloq kept, an import included, can go up to intervals.icu too, and go up again once intervals.icu no longer has it. Nothing goes up until you tap.

If part of an activity could not be read, a notice says which part, the track or the streams.

## An activity you cannot open

An activity that was removed opens a page with its name, sport, day and distance, and the day it went. It says why when it knows: it left intervals.icu, it was deleted in the health store it came from, or you removed it in Veloq. There is no retry, because there is nothing left to download.

If the stored details of an activity are damaged and no copy is left to rebuild them from, the page says so, with the day Veloq found out. Veloq tries its copies first, so you only see this once they have run out.
