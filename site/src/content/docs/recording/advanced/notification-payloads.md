---
title: Notifications and what they send
description: Which notifications Veloq can post, which libraries can have them, how a notification's sentence is chosen, and what leaves the phone to make one.
sidebar:
  order: 4
claims:
  - says: A library that is signed in to intervals.icu with OAuth gets pushes from a server, and a Garmin library has local alerts only, when the phone itself pulls an activity.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/library/capabilities.rs
  - says: A library signed in by a personal API key, a files-only library and the demo have no activity notifications.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/library/capabilities.rs
  - says: An activity the phone pulls itself is announced only when it started recently.
    proof: modules/veloqrs/rust/veloqrs/src/push/pulled.rs#ANNOUNCE_WITHIN
  - says: Each activity alerts once, and a later finding replaces the entry only while it is still in the tray, without a sound.
    proof: modules/veloqrs/rust/veloqrs/src/push/runs.rs#posts_again
  - says: The sentence is built on the phone, and the first of the achievements that holds is used.
    proof: modules/veloqrs/rust/veloqrs/src/notifications.rs#pick_highlight
  - says: A slower or faster finding against usual compares the activity's own time with its usual on that route or section and claims nothing inside a dead band.
    proof: modules/veloqrs/rust/veloqrs/src/stats/trend.rs#gap_to_usual
  - says: The usual counts only efforts within a number of days before the activity, and with fewer than three of them there is no finding.
    proof: modules/veloqrs/rust/veloqrs/src/stats/trend.rs#TREND_REACH_DAYS
  - says: A section counts as found by an activity only when it was cut within a window after the activity arrived.
    proof: modules/veloqrs/rust/veloqrs/src/notifications/pooled.rs#NEW_SECTION_WINDOW_SECS
  - says: The body is cut to a number of characters, and a place name to a smaller number.
    proof: modules/veloqrs/rust/veloqrs/src/notifications.rs#NOTIFICATION_BODY_MAX
  - says: A strength session says which muscles it worked, whatever the two switches say.
    proof: modules/veloqrs/rust/veloqrs/src/notifications.rs
  - says: A fitness step counts only when FTP rises by at least a number of watts over a trailing window, on the first activity of the day it first holds.
    proof: modules/veloqrs/rust/veloqrs/src/notifications/pooled.rs#MIN_FTP_STEP_WATTS
  - says: A second alert for one activity is posted only when it says something new.
    proof: modules/veloqrs/rust/veloqrs/src/push/runs.rs#posts_again
  - says: The server keeps the athlete id, platform and push token for a limited time, and at most a number of devices for each athlete.
    proof: oauth-proxy/src/devices.ts#DEVICE_TOKEN_TTL_SECONDS
  - says: The push carries the event type, the athlete id and the activity id, and nothing else.
    proof: oauth-proxy/src/pushMessages.ts#pushDataFor
  - says: For a phone that registered a push key, the server seals those fields under it, and the phone opens them.
    proof: modules/veloqrs/rust/veloqrs/src/push/sealed.rs#open_sealed
  - says: Once the phone has opened a sealed push, it refuses a plain activity push until it next registers.
    proof: modules/veloqrs/rust/veloqrs/src/push/sealed.rs#read_push
  - says: The phone makes the push key and keeps it in its own secure storage.
    proof: src/shared/app/pushKey.ts#ensurePushKey
  - says: The server remembers an event it has handled, so a repeat is not pushed twice.
    proof: oauth-proxy/src/webhook.ts
  - says: Fitness, wellness, achievement and settings events sync quietly and show nothing.
    proof: oauth-proxy/src/webhook.ts
  - says: On an iPhone a notification extension rewrites the plain push into the sentence.
    proof: push/ios/VeloqPushExtension/NotificationService.swift
  - says: On an iPhone signed out of Veloq the plain line stands and a tap opens the app, not the activity.
    proof: push/ios/VeloqPushExtension/NotificationService.swift#fallback
---

A Veloq notification is built on the phone, from your own library, and the server that delivers it never sees what it says. This page lists the kinds, who can have them, how a sentence is chosen and what travels.

## The kinds

| Kind                             | When                              | Needs the Veloq switch      | Server involved                                |
| -------------------------------- | --------------------------------- | --------------------------- | ---------------------------------------------- |
| New activity                     | An activity arrives                    | Yes                         | With intervals.icu OAuth, yes. With Garmin, no |
| Recording in progress            | You are recording                 | The phone's permission only | No                                             |
| Recording interrupted            | Android closed the app mid-ride   | The phone's permission only | No                                             |
| Rest over                        | A rest ends in a strength workout | The phone's permission only | No                                             |
| A linked browser asks to connect | A paired browser wakes the phone  | Its own flow                | Yes, with an opaque id                         |

## Which libraries can have activity notifications

- **intervals.icu by OAuth.** The server tells the phone, so the phone can be told while Veloq is closed.
- **Garmin connection.** Local only: no token leaves the phone. The phone announces an activity when it pulls the activity itself, which it does while the app is open. It does not poll while it is closed. An activity counts only if it started in the last {{fact recording.pulledRideHours}} hours, since the first pull reaches back months and those activities are history, not news.
- **intervals.icu by personal API key.** None. The app says: "{{label notifications.settings.requiresOAuth}}"
- **Files only.** None. "{{label notifications.settings.requiresRideSource}}"
- **Apple Health, Health Connect.** None on their own. Beside a source that can notify, a health workout of the last {{fact recording.pulledRideHours}} hours is announced too, when a launch or a return to the app reads it.
- **Demo.** None.

## Turning them on

Open **{{label navigation.settings}}**, then **{{label notifications.settings.title}}** and choose **{{label notifications.settings.enable}}**. With a source that pushes, the privacy notice comes first and you accept it with **{{label notifications.privacy.accept}}**, then the phone asks its own permission. Five further switches, **{{label notifications.settings.sectionPr}}**, **{{label notifications.settings.fasterThanUsual}}**, **{{label notifications.settings.fitnessMilestone}}**, **{{label notifications.settings.slowerThanUsual}}** and **{{label notifications.settings.strengthSession}}**, are on by default.

## How the sentence is chosen

Veloq goes down this list for the activity and uses the first line that holds. A word in double braces stands for a name or a time that Veloq fills in.

1. A record on a named route: "{{label notifications.activityBody.routePr}}", with how much faster when it is known.
2. A record on one section: "{{label notifications.activityBody.sectionPr}}".
3. Records on several sections: "{{label notifications.activityBody.sectionPrMany}}".
4. A record on a route with no name: "{{label notifications.activityBody.routePrUnnamed}}".
5. A fitness milestone.
6. Faster than usual on a named route: "{{label notifications.activityBody.fasterOnRoute}}".
7. Faster than usual on some of its sections: "{{label notifications.activityBody.sectionSummarySlower}}".
8. Slower than usual on a named route, then on a named section: "{{label notifications.activityBody.slowerOnRoute}}", "{{label notifications.activityBody.slowerOnSection}}".
9. A section the activity found: "{{label notifications.activityBody.newSection}}".
10. Otherwise the plain "{{label notifications.activityRecorded.title}}" over the activity's name.

Lines 1 to 4 need **{{label notifications.settings.sectionPr}}** on, line 6 and the faster count in line 7 need **{{label notifications.settings.fasterThanUsual}}** on, line 8 and the slower count in line 7 need **{{label notifications.settings.slowerThanUsual}}** on, and line 9 needs **{{label notifications.settings.newSection}}** on, and a line whose switch is off is skipped for the next one. The muscles line of a strength session needs **{{label notifications.settings.strengthSession}}** on. Usual on a route or a section is the median of the three efforts just before the activity in its direction, counting none more than {{fact routes.trendReachDays}} days older than the activity, and the activity's own time is compared with it. With fewer than three such efforts there is no usual, and no line about it: a move inside {{fact recording.notificationUsualDeadbandPercent}} % of usual, or under a second, claims nothing. Line 7 needs at least one faster section out of two or more, so "0 of 7" is never written. When there is room, the same count follows any other line, as in "{{label notifications.activityBody.sectionPr}} · {{label notifications.activityBody.sectionSummary}}". A section counts as found by the activity when the engine cut it within {{fact recording.newSectionMinutes}} minutes of the activity arriving, and every other activity over it had arrived at least that long before. The titles are **{{label notifications.activityPr.title}}**, **{{label notifications.activityFaster.title}}** and **{{label notifications.activityRecorded.title}}**. The body is cut to {{fact recording.notificationBodyMax}} characters, since that is about what an Android lock screen shows before it collapses the line, and a route or section name inside it to {{fact recording.notificationPlaceMax}}, or fewer when the body would otherwise run over. With route matching off there are no route or section lines.

A strength session says **{{label notifications.activityBody.strengthMuscles}}** whatever the two switches say.

### Milestones

- **FTP** counts when it has risen by at least {{fact recording.notificationFtpWatts}} W (the default, which can be changed) over the last thirty days. It is said once, on the first activity of the day on which the rise first holds, so a day's second activity does not repeat it.
- **Running and swimming pace** count on the day whose reading improved the trend, past the dead band of the trend table. Again, only the day's first run or swim can carry it.

### One alert for each activity

Each activity alerts once. On Android, if Veloq finds something new, such as a record found after the plain entry was posted, it changes the entry while it is still in your tray, without a sound. An identical entry is never posted twice, so a dismissed entry does not come back. On iPhone, what a dismissed entry does when something new turns up is not yet checked, so this page makes no promise about it.

## What leaves the phone

{{diagram alert-is-posted}}

For a library that is pushed, the phone gives the server a **push token, its platform, the athlete id and a push key**, a random key the phone makes once and keeps in its own secure storage. The server keeps them for {{fact recording.deviceTokenDays}} days, renews them once half that time has passed as the app opens, and holds at most {{fact recording.devicesPerAthlete}} devices for an athlete.

When intervals.icu tells the server about an activity, the server sends the phone the event name, the athlete id and the activity id, sealed under the phone's push key with the time it was sent, with on an iPhone the title and body of the plain line. The message goes through Expo, then Apple or Google, and they see that a message was sent, its time and its size, but not who it is for or which activity. The server holds the key, so the ids are hidden from the companies that deliver the message and not from the server. A phone running a version that sent no key gets the fields unsealed. The server remembers an event it has handled for a few minutes, so a repeat is not pushed twice. **The sentence is never on the server.**

The phone opens the sealed fields itself. A message that does not open under its key is not acted on: Android posts nothing for it, and an iPhone shows the server's plain line with nothing fetched and no activity to open. Once the phone has opened a sealed push, a push that arrives with the ids unsealed is treated the same way, since anyone holding the push token and the athlete id could send one. That holds until the phone next registers with the server, so a server that has lost the key does not leave the phone silent.

- **iPhone.** The server sends a plain "Activity Recorded", and a notification extension on the phone opens the sealed fields and rewrites it into the sentence, which is possible even after you force-quit the app. If the rewrite fails, the plain line stands. A phone restarted and not yet unlocked cannot read its push key, so it shows the plain line. On a phone signed out of Veloq the plain line is posted without the activity it names, so a tap opens the app and not an activity the library does not hold.
- **Android.** A silent push wakes a worker, which builds the text. A registration made by an older version, with no credential, gets a visible push instead. After a force stop, Android delivers nothing until the app is opened again.
- **Fitness, wellness, achievement and settings events** sync quietly and show nothing.
- **Turning notifications off** removes the token. If the server cannot be reached the app says so, and the record lapses after {{fact recording.deviceTokenDays}} days anyway.

The phone also asks Expo for a push token. Veloq has not yet checked the iPhone side end to end, and an iPhone may show two entries for one upload.
