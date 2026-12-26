---
title: Widgets and shortcuts
description: The Home Screen widgets, how fresh they are, and the ways to open Veloq ready to record from outside the app.
sidebar:
  order: 6
claims:
  - says: Every one-tap way into recording opens the record screen idle, so a tap in a pocket does not start a recording.
    proof: src/features/recording/lib/armCountdown.ts
  - says: On Android a Quick Settings tile opens an activity, and on iPhone a Control, Siri, Spotlight and Shortcuts can open one.
    proof: widget/android/java/RecordTileService.kt
  - says: A Control needs iOS 18, and Siri and Shortcuts offer a start phrase for the sports the athlete has recorded.
    proof: widget/ios/shared/VeloqAppShortcuts.swift
  - says: Choosing the metrics of the summary widget on an iPhone needs iOS 17, and an older iPhone gets a fixed set.
    proof: widget/ios/VeloqWidget/WidgetMetricIntent.swift
  - says: The widget age line turns amber after a day, on Android and on iPhone.
    proof: widget/android/java/SnapshotAge.kt
  - says: The Android widget refreshes in the background on a schedule, and every sync refreshes it.
    proof: modules/veloqrs/android/src/main/java/com/veloq/WidgetDataRefreshWorker.kt
  - says: Signed out or in the demo, a widget shows sample data marked as the demo.
    proof: src/features/home/lib/widgetSnapshot.ts
  - says: The Plan widget picks its days by the phone's date, so it moves on at midnight without the app, and each row opens Plan on that day.
    proof: widget/android/java/PlanWidgetModel.kt#dayUrl
  - says: A note, and an illness or injury mark a source sent, never reach the Plan widget.
    proof: modules/veloqrs/rust/veloqrs/src/widget_snapshot/plan.rs#shown
  - says: A plan change asks for a widget refresh.
    proof: src/features/home/hooks/usePlanWidgetRewrite.ts#scheduleWidgetSnapshot
---

Veloq has five Home Screen widgets and a few ways to open the app ready to record. All of it is on the phone, with nothing sent to a server.

## The widgets

- **Summary**: a headline figure, how it changed over the plot's days, and a plot of the headline alone with its two limits printed. Larger sizes add form, your supporting figures and a record button. See below.
- **Latest activity**: the last activity, how it compared on its route, and any records.
- **Insights**: your top insights, and you choose which kinds.
- **Strength**: a body diagram of the last thirty days.
- **Plan**: what is planned today, and on a medium widget the next two days too. See below.

On Android every widget resizes, and Summary and Insights have a setup screen where you pick up to four supporting figures. The Summary setup screen also has the fatigue line choice. On an iPhone widgets sit on the Home Screen only, not the Lock Screen. Choosing the figures, or the kinds of insight, needs iOS 17, and an older iPhone shows a fixed set.

### What Summary shows

Every size reads in the same order: the name, one big number, its change in words, then the plot.

- **Small**: the headline and its change, such as "+6" over "30 days", then a plot of the headline. Where the box is wide enough, form and its zone sit beside the headline.
- **Medium**: the headline, its change and its plot on the left. On the right are fatigue's number, form with its zone, and your supporting figures. Short boxes and large text drop the last figures first.
- **Large**: the same, with six weeks of form over its zones. From 300 dp tall, fatigue also gets a plot under the headline.

The change covers the days the plot shows, and the caption says how many. With less history it says the real number of days.

The plot draws the headline alone. Fatigue's line is off by default, so it no longer shares the plot. To turn it on, use **Show fatigue line** in the summary card settings in the app, or the choice on the widget's own setup screen on Android and in its edit screen on iPhone. Fatigue then gets a plot of its own, with its name, number and limits. On a small or medium widget it takes room from the last supporting figures. When the box is too small for both, fatigue stays a number.

Without a fitness source, the widget leads with the week's time, then the week's activities and weight, and draws no plot. The headline choice on the widget's own setup screen lists the week beside fitness, form and HRV, and a widget set to one of those keeps it.

The plot's scale does not start at zero. It runs from the lowest to the highest value of the days shown, rounded out, and is never narrower than 10 points. Both limits are printed, and there is no fill under the line. A steady month can therefore look steep, so read the limits and the change in words. <!-- figure: LOAD_PLOT_SPAN in home/lib/plotScale.ts -->

Widgets refresh after every sync. Android also refreshes them every six hours when it has network and battery to spare, and where you have turned on the background Garmin check, that runs first in the same pass. An iPhone reloads about every four hours, but iOS decides when. Past a day without a refresh, the age line turns amber on both. Signed out or in the demo, a widget shows sample figures marked as the demo.

### What Plan shows

Plan is your week on the Home Screen, minus the scrolling. Small shows today's first entry, with a count of anything else planned that day. Medium shows today, tomorrow and the day after, one row each. A day with nothing on it says so, and the rows hold their places either way.

The widget keeps the coming week on the phone and picks today by the phone's own date, so it moves on at midnight without opening Veloq. Tap a row and Plan opens on that day.

Races, sessions and your own time off show. Notes stay off it, and so does an illness or injury mark a connected source sent, since anyone can glance at a Home Screen. With nothing planned in the coming week, or when Veloq has not written the plan yet, the widget asks you to open Veloq. Signing out or deleting the library clears it.

## Starting to record from outside

Every one of these opens Veloq on the record screen with the sport chosen. You still tap start. That is on purpose, so a tap in a pocket records nothing.

| | Android | iPhone |
|---|---|---|
| Hold the app icon | Three recent sports | Three recent sports |
| Quick Settings tile | Yes | No |
| Control Centre, Lock Screen, Action Button | No | iOS 18 and later |
| Siri, Spotlight, Shortcuts | No | "Start an activity on Veloq", or a recent sport |
| Widget button | Summary, medium and up | Summary, medium and large |

## Outside the app while you record

An Android recording has a notification with the clock, distance, average speed and a route trace, and buttons for pause, lap and finish. An iPhone has a Live Activity and Dynamic Island with the clock, distance, speed and trace, and a pause button on iOS 17 and later. An iPad has no Live Activities. [Notifications](../notifications/) lists what else Veloq posts.
