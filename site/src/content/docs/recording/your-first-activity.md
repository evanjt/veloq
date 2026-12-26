---
title: Your first activity
description: Starting a recording from the feed, what the screen shows while you move, and what happens to it when you stop.
sidebar:
  order: 2
claims:
  - says: The record button is on the feed and is not shown while a recording is under way.
    proof: src/features/recording/components/RecordFAB.tsx#RecordFAB
  - says: Sports are offered in three modes, with GPS, indoors with no GPS, and logged by hand.
    proof: src/features/recording/lib/recordingModes.ts
  - says: A library signed in to intervals.icu, with a Garmin connection, with files only or in the demo can record, and only an intervals.icu library with write access uploads.
    proof: src/features/recording/hooks/useCanRecord.ts#useCanRecord
  - says: The review fills in a name from the time of day and the sport, and asks for a type and notes.
    proof: src/features/recording/hooks/useActivityNameGeneration.ts
  - says: The first save that could upload asks whether to upload recordings to intervals.icu, and the answer sets Auto-upload.
    proof: src/features/recording/lib/saveReviewedRecording.ts
  - says: A recording is saved on the phone first and uploaded after, and intervals.icu is the only place it is uploaded to.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/recording_destination.rs
  - says: The phone's copy of an uploaded recording is removed once the upload is confirmed, and the activity stays in the library as the synced one.
    proof: modules/veloqrs/rust/veloqrs/src/net/upload_recording/owed.rs
  - says: A recording is backed up on the phone while it runs, and an interrupted one is offered back on the record screen.
    proof: src/features/recording/lib/interruptedRecording.ts
---

You do not need a watch or a sensor to record. The phone's GPS is enough for a walk, a run or a bike ride, and the same screen logs an indoor session or a game of tennis.

## Starting

Tap the round button on the **{{label navigation.feed}}** tab. It opens **{{label recording.startActivity}}**.

{{walk feed-record}}

Pick a sport from the chips. The last few you used come first, and **{{label recording.moreSports}}** shows the full list. A sport belongs to one of three modes:

- **With GPS** (distance, speed and a map).
- **Indoors** (a trainer, a treadmill, a pool): no GPS needed, and the figures come from sensors if you have them.
- **Logged by hand**: the start button opens a form instead of a clock. The length you type ends at the moment you tap **{{label recording.continue}}**, so the activity starts that long before it.

Then tap the start button, which names the sport it starts.

If you are not signed in to anything, the record screen asks you to sign in first. A library with a Garmin sign-in, files only, or the demo can record too. These keep the activity on the phone, since there is nowhere for Veloq to send it.

## While you move

The screen shows the clock and figures for the sport, and a map for a GPS activity. Until you choose otherwise, the figures are the ones your paired sensors and the recording itself can fill: speed or pace, distance, moving time and climb, with heart rate, power and cadence added when a sensor supplies them. Press and hold a figure to change which ones show. A change you make to a cycling activity stays with cycling, and runs keep their own. Pause, lap and finish are on the same screen, and a lock keeps a pocket from ending the session. Lock the phone or switch to another app and the recording carries on. Tap **{{label recording.returnToRecording}}** on any screen to get back to it.

[GPS and auto-pause](../advanced/gps-and-auto-pause/) says how the position is filtered and when a stop becomes a pause.

## When you stop

**{{label recording.reviewActivity}}** fills in a name from the time of day and the sport. Give it a type and notes. If you stopped late on a GPS track, tap **{{label recording.trim}}** on the map to trim the ends. Then save, resume or discard.

Veloq saves to the phone first. The first time a save could be uploaded, it asks **{{label recording.autoUploadQuestionTitle}}**. **{{label recording.autoUploadQuestionUpload}}** turns Auto-upload on, and **{{label recording.autoUploadQuestionKeep}}** leaves your recordings on the phone until you send one yourself.

Once intervals.icu confirms an upload, Veloq reads the activity back and removes its own recording. What stays is the synced activity in your library, not a second copy.

## If it is cut short

A recording is backed up while it runs. If the phone restarts or the system closes Veloq, open the record screen and it offers to resume. See [resuming a recording](../advanced/resuming-a-recording/).
