---
title: Reading the charts
description: One lane per stream, the marker that follows your finger, the intervals table and the zones.
sidebar:
  order: 5
claims:
  - says: The charts are one lane per stream stacked on one axis, each at its own scale with its own average line.
    proof: src/features/activity/components/ActivityChartsSection.tsx
  - says: A lane appears only when the activity has the stream, and speed or pace shows, never both.
    proof: src/features/activity/lib/chartConfig.ts
  - says: At least one lane stays on, and the choice is kept for every activity.
    proof: src/features/activity/components/ActivityChartsSection.tsx
  - says: Dragging sideways along a chart moves a marker on the map with no hold, and up and down still scrolls.
    proof: src/shared/charts/useChartGestures.ts
  - says: The intervals or laps table is open and tapping a row marks its range on the map.
    proof: src/features/activity/components/IntervalsTable.tsx
  - says: One row previews the time in each zone and opens a full zones page.
    proof: src/features/activity/components/ActivityChartsSection.tsx
  - says: Samples under the sport's auto-pause speed count as stopped and are left out of the pace line and its average.
    proof: src/features/activity/lib/chartConfig.ts
  - says: The weather lanes show the air temperature, feels-like, wind and gust intervals.icu holds for the activity, and Veloq asks no weather service.
    proof: src/features/activity/lib/chartConfig.ts
---

The charts are the first tab of an activity. Each stream the activity has gets a lane, and the lanes stack on one shared axis so you can run your eye down the page: the hill in the elevation lane, the heart rate climbing under it.

## Lanes

The chips switch lanes on and off:

| Chip | Shows |
|---|---|
| Power | watts |
| HR | heart rate |
| Cad | cadence, in steps a minute on foot |
| Speed | for every sport not read as pace |
| Pace | for runs and walks, and for swims per 100 m or 100 yd | <!-- figure: the swim pace unit in activity/lib/chartConfig.ts -->
| GAP | grade-adjusted pace, from intervals.icu |
| Elev | altitude |
| Grade | smoothed gradient |
| W'bal | W' balance, from intervals.icu |
| Temp | the device's temperature |
| {{label chartTypes.airTemp}} | air temperature |
| {{label chartTypes.feels}} | feels-like temperature |
| {{label chartTypes.wind}} | wind speed, with the compass point of the wind at the point you drag to |
| {{label chartTypes.gust}} | wind gust speed |

The four weather lanes are the weather intervals.icu holds for the activity, so an activity with none has no such chip. Veloq asks no weather service. Each lane's title ends with its source, so the device's temperature and the weather's are not mistaken for one another.

A chip is there only when the activity has the stream, so a swim has no Power chip, and you never get speed and pace together. Grade-adjusted pace and W' balance come from intervals.icu, so an activity from a file, a recording or a health store has neither.

The first time, you see power for a sport that measures it, pace for a swim, and heart rate for the rest. At least one lane stays on, and what you choose is kept for every activity. The height of a lane shrinks as lanes are added so they all fit.

Each lane draws its own average line. Speed and pace average distance over moving time, and a stretch slower than the sport's auto-pause speed counts as stopped: it is left out of the pace line and the average.

The horizontal axis can be distance or time.

## Following a point

Put a finger on a chart and drag sideways. A marker follows on the map. You do not have to hold first. Dragging up or down still scrolls the page. A tap pins a point.

When a long activity has more samples than the chart has pixels, each pixel keeps its first, lowest, highest and last, so a sprint's spike is not smoothed away.

The chart can go full screen, which turns a phone to landscape. **Show data** gives the same chart as a table, which is also what a screen reader reads.

{{walk activity-charts}}

## Intervals and laps

Under the lanes is a table, headed Intervals or Laps depending on what the items are, with distance, time, speed or pace, heart rate and power for each. Chips above it give the count and total time per zone. Tap a row and its range is marked on the map. Tap it again to clear it. The table is open, not folded away.

## Zones

One row previews the time you spent in each zone. Tap it for the full page.

{{walk activity-zones}} Where the edges come from, and why a heart rate on an edge counts where it does, is in [time in zones](../../maps-and-charts/advanced/time-in-zones/).
