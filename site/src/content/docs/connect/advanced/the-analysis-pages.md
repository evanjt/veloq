---
title: The analysis pages
description: What Volume, Curves, Zones, Periods and Explore work out on a computer, and the limits and rules behind each figure.
sidebar:
  order: 1
claims:
  - says: The Analysis group lists Fitness, Volume, Curves, Zones, Periods, Explore and Insights.
    proof: web/connect/pages.ts#NAV
  - says: Volume groups by week, month or year, measures time, distance, climb, load or the count of activities, and draws totals or a running total through the year.
    proof: web/connect/volume.ts#MEASURES
  - says: A power curve is read for cycling, a pace curve for running and swimming, and a heart rate curve for cycling and running.
    proof: web/connect/curves.ts#KIND_SPORTS
  - says: Grade-adjusted pace is offered for a running pace curve.
    proof: web/connect/curves.ts
  - says: Power zones are set for cycling only, and the other sports are read by heart rate.
    proof: web/connect/zones.ts#hasPowerZones
  - says: Zones groups time by week or month and shows it as time or as a share.
    proof: web/connect/zones.ts#zonesChoices
  - says: Explore draws any of thirteen figures against another, or a figure against the date.
    proof: web/connect/explore.ts#FIGURES
  - says: Explore fits an ordinary least squares line, and its spread is the square root of the squared residuals over the points less two, and zero for two points.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/fitness/activity_columns.rs#fit_line
  - says: No line is drawn for fewer than two points or for points that all share one horizontal value.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/fitness/activity_columns.rs#fit_line
  - says: Normalised power is the fourth root of the mean fourth power of the 30 second rolling mean of power.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/fitness/ride_metrics.rs#normalised_power
  - says: The efficiency factor needs power, and decoupling compares it between the two halves of the activity by time.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/fitness/ride_metrics.rs#efficiency
  - says: A change on Periods is marked only when it passes a deadband set for each figure, and fatigue, form, climb and load carry no good or bad.
    proof: modules/veloqrs/rust/veloqrs/src/stats/trend_table.rs#TREND_METRICS
  - says: The percentage change is the move over the earlier total, rounded, and absent when the earlier total is not above zero.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/screens/trends.rs#stat_trend
  - says: No change is judged while either period is not fully on the phone.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/screens/trends.rs#summary_comparison
---

The analysis pages are in the sidebar's **{{label connectPage.nav.analysis}}** group. They read the same library as the phone and add the choices a wide screen is good for: any period, several sports at once, and every choice kept in the page's address, so a bookmark or a copied link reopens the same chart.

{{walk connect-fitness}}

## Volume

**{{label connectPage.volume.bucketLabel}}** is a week, a month or a year. **{{label connectPage.volume.measureLabel}}** is time, distance, climb, load or the count of activities. **{{label connectPage.volume.viewLabel}}** is the totals of each bucket, or **{{label connectPage.volume.view.cumulative}}**, which runs through the year. Activities with no recorded load are counted apart, so a load total is never read as if they held a zero.

## Curves

A curve is the best figure you held for each duration, for one sport at a time: power for cycling, pace for running and swimming, and heart rate for cycling and running. A running pace curve can be **{{label connectPage.curves.gap}}**.

One chart holds up to {{fact link.curveWindows}} windows, each a period, so this year can sit over last year's {{label connectPage.curves.lastYearSameDates}}. A window with no effort in it says so instead of drawing a flat line.

## Zones

**{{label connectPage.zones.kind}}** is power or heart rate. Power zones are set for cycling only, and every other sport is read by heart rate. Time in each zone is grouped by week or month and shown as time or as a share. The zones are the ones in Settings, so a change to a threshold moves what this page counts. [Thresholds and zones](../../../fitness/advanced/thresholds-and-zones/) says where they come from.

## Periods

Two periods side by side, **{{label connectPage.periods.a}}** and **{{label connectPage.periods.b}}**, with each figure's total and the change between them. **{{label connectPage.periods.swap}}** exchanges them.

A mark is drawn only when the move passes a deadband that belongs to the figure: fitness and fatigue must move by more than a point, and form by twice that, since form is the difference of the two. The percentage is the move over the earlier total, rounded to a whole number, and it is left off when the earlier total is nil.

Fatigue, form, climb and load carry no good or bad, because a higher figure is neither. Fitness and the hours, activities and distance of a week do.

When either period is not fully on the phone, the page says **{{label connectPage.periods.partial}}** The total of what the phone holds is not the period's total, so a move against it would be a move you never made.

## Explore

**{{label connectPage.explore.xAxis}}** and **{{label connectPage.explore.yAxis}}** each take one of thirteen figures, and the horizontal axis can instead be the **{{label connectPage.explore.figure.date}}**, which draws a figure through time. The read holds the newest {{fact link.exploreMostActivities}} activities of the period, so a wide period over a large library draws the recent ones.

The line is an ordinary least squares fit, `y = a + bx`. The spread beside it is how far the points sit from the line: the square root of the sum of the squared gaps divided by the number of points less two. A line through a single pair fits them exactly, so their spread is zero. No line is drawn for a single point, or when every point shares one horizontal value.

Three of the figures are worked out from the activity's own data:

- **{{label connectPage.explore.figure.normalisedPower}}** is the fourth root of the mean fourth power of a {{fact rideScore.rollingSeconds}} second rolling mean of power. It needs a power meter.
- **{{label connectPage.explore.figure.efficiencyFactor}}** is normalised power divided by mean heart rate, and needs power.
- **{{label connectPage.explore.figure.decoupling}}** is the efficiency factor of the first half less that of the second, over the first, as a percentage, with the halves cut by time. A positive figure means the second half gave less power for each heartbeat.
