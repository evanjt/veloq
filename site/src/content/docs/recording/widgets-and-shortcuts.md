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
---

Veloq has four Home Screen widgets and a few ways to open the app ready to record. All of it is on the phone, with nothing sent to a server.

## The widgets

- **Summary**: a headline figure, a sparkline and supporting figures. On a medium or larger size it has a record button.
- **Latest activity**: the last activity, how it compared on its route, and any records.
- **Insights**: your top insights, and you choose which kinds.
- **Strength**: a body diagram of the last thirty days.

On Android every widget resizes, and Summary and Insights have a setup screen where you pick up to four supporting figures. On an iPhone widgets sit on the Home Screen only, not the Lock Screen. Choosing the figures, or the kinds of insight, needs iOS 17, and an older iPhone shows a fixed set.

Widgets refresh after every sync. Android also refreshes them every six hours when it has network and battery to spare, and where you have turned on the background Garmin check, that runs first in the same pass. An iPhone reloads about every four hours, but iOS decides when. Past a day without a refresh, the age line turns amber on both. Signed out or in the demo, a widget shows sample figures marked as the demo.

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
