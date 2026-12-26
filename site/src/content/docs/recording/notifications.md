---
title: Notifications
description: The messages Veloq can send, how to turn them on, and which ones need nothing from a server.
sidebar:
  order: 7
claims:
  - says: The plan reminder is one notification a day for the next 14 days, none for an empty day.
    proof: src/features/settings/lib/planReminder/planReminder.ts
  - says: Finish on the Android notification of a strength workout stops it and opens its review, as Finish on the workout screen does.
    proof: src/features/recording/lib/endStrengthSession.ts
  - says: Activity notifications need a library with a source that announces a new activity, and a personal API key, files only and the demo have none.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/library/capabilities.rs
  - says: The switch is off until the athlete turns it on, and the first time shows a privacy notice.
    proof: src/i18n/locales/en-GB.json#privacyHint
  - says: Recording, interrupted-recording and rest-over notifications need only the phone's own permission.
    proof: src/features/recording/lib/liveActivity/restAlert.ts
  - says: Personal bests, faster than usual, slower than usual, fitness milestones and strength sessions have their own switches.
    proof: src/i18n/locales/en-GB.json#strengthSession
  - says: Faster and slower than usual compare the activity with the three efforts before it in its direction, none older than a number of days.
    proof: modules/veloqrs/rust/veloqrs/src/stats/trend.rs#TREND_REACH_DAYS
---

Veloq posts a few kinds of notification. Most can be left off, and several need nothing from us at all.

## Turning on activity notifications

Open **{{label navigation.settings}}**, then **{{label notifications.settings.title}}** under **{{label settings.groupCollects}}**.

{{walk settings-notifications}}

Choose **{{label notifications.settings.enable}}**. With a source that pushes, the privacy notice comes first and the phone asks its own permission after it. Six more switches, **{{label notifications.settings.sectionPr}}**, **{{label notifications.settings.fasterThanUsual}}**, **{{label notifications.settings.fitnessMilestone}}**, **{{label notifications.settings.slowerThanUsual}}**, **{{label notifications.settings.newSection}}** and **{{label notifications.settings.strengthSession}}**, choose which findings are worth a message. A kind that is off falls back to the plain activity entry.

Faster and slower than usual compare the activity with the three efforts before it on the same route or section, in the same direction. An effort more than {{fact routes.trendReachDays}} days older than the activity is not counted, so an activity after a long break, with fewer than three efforts left to compare, sends no such message.

Notifications need an intervals.icu sign-in made with OAuth, or a Garmin connection. A personal API key, a files-only library and the demo have none, and the screen says which applies to you.

## The ones that need no switch

These need only the phone's own permission, and no server is involved:

- **Recording in progress.** The Android notification, or the iPhone Live Activity, while you record. Press it to land back on the recording. On Android, an activity has Pause, Lap and Finish, and a strength workout has Finish, which stops it and opens the review.
- **Recording interrupted.** If Android closes Veloq during an activity, a notification offers to resume it.
- **Rest over.** In a strength workout, when a rest ends, with the next set.
- **Planned today.** The daily plan reminder, off until you turn it on under **{{label planReminder.switch}}** on the **{{label planReminder.pageTitle}}** page. It names the sessions and races planned for the day and says nothing on an empty day. The phone holds the next 14 days of them, so if you do not open Veloq for 14 days they stop until you do. It arrives under **{{label planReminder.channelName}}**. More on [planning your training](../../fitness/planning/).

## What is sent to make one

For an activity notification, the phone's push token, your athlete id and a key the phone made are stored on our server for a limited time, and the push carries the event type and the ids sealed under that key, never the sentence. The companies that deliver it see that one was sent, not who it is for or which activity. The sentence is built on the phone from your own library. [Notifications and what they send](../advanced/notification-payloads/) is the full account.
