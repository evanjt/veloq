---
title: Resuming a recording
description: How often a recording in progress is saved, what happens when the phone closes Veloq mid-ride, and how the activity comes back.
sidebar:
  order: 2
claims:
  - says: A recording in progress is written to the phone on a timer, on each status change and each lap, and when the app leaves the screen.
    proof: src/features/recording/lib/recordingSession.ts#armBackups
  - says: Where a timer cannot run in the background, each location batch, or indoors each sensor notification, writes the backup instead.
    proof: src/features/recording/lib/backgroundLocation.ts
  - says: The interval between backups is a constant.
    proof: src/features/recording/lib/constants.ts#BACKUP_INTERVAL_MS
  - says: The offer to resume is a card on the record screen, made only there, and only to a signed-in athlete.
    proof: src/features/recording/lib/interruptedRecording.ts#promptInterruptedRecording
  - says: A backup of an activity the library already holds is deleted instead of offered.
    proof: src/features/recording/lib/interruptedRecording.ts#promptInterruptedRecording
  - says: Later leaves the backup and its notice in place, so the next visit offers the activity again.
    proof: src/features/recording/lib/interruptedRecording.ts#promptInterruptedRecording
  - says: A restored activity comes back paused, with the time since the last save credited as paused time.
    proof: src/features/recording/lib/restoreRecordingBackup.ts#restoreRecordingBackup
  - says: An activity that auto-pause paused stays auto-paused, and resumes when the rider sets off.
    proof: src/features/recording/lib/restoreRecordingBackup.ts#restoreRecordingBackup
  - says: A headless location batch keeps a recording activity recording.
    proof: src/features/recording/lib/restoreRecordingBackup.ts#restoreRecordingBackup
  - says: Android shows a notification on the Interrupted recordings channel, and the iPhone card says recording stopped once it goes stale.
    proof: src/features/recording/lib/recordingNotification.ts
  - says: The iPhone card goes stale after a fixed time without a refresh.
    proof: src/features/recording/lib/constants.ts#LIVE_ACTIVITY_STALE_MS
  - says: After a stop the iPhone card stays on the lock screen for a fixed time with the final figures.
    proof: src/features/recording/lib/constants.ts#LIVE_ACTIVITY_ENDED_DISMISS_MS
  - says: Signing out stops an activity and holds it for the athlete who recorded it, and it reopens only for that athlete.
    proof: src/features/recording/lib/holdRecordingOnSignOut.ts#holdRecordingOnSignOut
---

A phone can close an app at any time: the battery saver, a call, memory pressure. Veloq writes a recording down as it goes so that an activity is not lost when that happens.

## What is written, and when

While you record, Veloq saves the activity to the phone:

- every {{fact recording.backupSeconds}} s,
- on every change of state, that is a pause, a resume or a stop,
- on each lap,
- and when the app leaves the screen.

The timer stops when the screen does. Out of the foreground, each batch of positions from the location service writes the backup, and indoors each sensor reading does. A kill therefore loses at most one interval of the activity, as long as the writes land. If one fails, the recording screen says so, since from then on a kill would lose everything since the last write that did land.

The interval is {{fact recording.backupSeconds}} s because iOS gives an app a short time to finish its work after it leaves the screen.

{{diagram interrupted-ride-returns}}

## How the activity is offered back

The next time you open the **record screen**, and only there, a card above the map asks **{{label recording.resumePrevious}}** and says when the activity started and how much moving time it had. It is a card and not a pop-up, so the screen stays usable while you decide. You are offered:

- **{{label recording.controls.resume}}**, which opens the activity.
- **{{label recording.resumeLater}}**, which closes the card and keeps the activity. The next visit asks again.
- **{{label recording.discard}}**, which deletes the backup.

Veloq asks only while you are signed in and no other recording is under way. A backup of an activity the library already holds, which means the activity did save before the app closed, is deleted instead of offered.

## What state it comes back in

An activity comes back **paused**, and the time since its last save counts as paused time, so the gap is not added to your moving time. Two cases differ:

- An activity that **auto-pause** had paused stays auto-paused, and resumes when you set off, just as it would have.
- When Android starts Veloq again only to deliver a batch of positions, an activity that was recording keeps recording. You were moving, and the positions carry their own times.

Pressing Resume continues the same activity, with the same laps, the same data fields and the route you were following.

## Telling you outside the app

- **Android.** If the system killed the process, a notification on the **{{label recording.interruptedNotice.channel}}** channel says **{{label recording.interruptedNotice.title}}**, and that tapping it resumes.
- **iPhone.** The Live Activity is refreshed every {{fact recording.liveActivityRefreshSeconds}} s while Veloq is alive. If it goes {{fact recording.liveActivityStaleSeconds}} s without a refresh, the card stops its clock. On a GPS activity, whose location updates keep Veloq awake, it reads **{{label recording.interruptedNotice.card}}**. On an indoor activity Veloq can be suspended on a locked phone while it records, so the card reads **{{label recording.interruptedNotice.cardPaused}}** and says only that its updates paused. A lift card never says the recording stopped, since the engine holds the lift: it keeps the exercise and the next set and drops only the rest countdown. A card that said nothing would send you to an app that had been recording all along, so the margin is wide.
- After you stop an activity on an iPhone, the card keeps its final figures on the lock screen for up to {{fact recording.liveActivityEndedMinutes}} minutes, reading **{{label recording.endedCard}}**.

## Signing out mid-ride

An activity belongs to the athlete who started it. If you sign out during one, Veloq stops it and holds it for that athlete. It is offered again only after that athlete signs in, never to another account.
