---
title: Strength workouts
description: Recording a lifting session set by set, resting between sets, setting up your bars and plates, and getting workouts in and out.
sidebar:
  order: 5
claims:
  - says: Weight Training opens the strength recorder, which starts empty, from a plan, from a previous session or from a saved workout.
    proof: src/features/recording/components/StrengthStart.tsx
  - says: A workout can be saved and started again, and the phone cannot rename or delete a saved workout.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/strength/saved.rs
  - says: Lifts grouped as a superset or circuit alternate set by set, and rest waits for the end of the round.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/strength/live.rs
  - says: An exercise that is added brings the sets from the last session that had it.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/strength/live.rs
  - says: Rest is off until it is set, and has presets to choose from.
    proof: src/features/recording/lib/strengthRest.ts
  - says: A live workout is kept in the database as it changes, so it survives a restart, and only one is live at a time.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/strength/live.rs
  - says: Warm-up sets are left out of the saved file and the summary.
    proof: modules/veloqrs/rust/veloqrs/src/strength/summary.rs
  - says: The equipment screen lists bars, plates and fixed weights, and the focus view draws the plates for each side.
    proof: modules/veloqrs/rust/veloqrs/src/strength/loading.rs
  - says: Plates are chosen by the fewest plates, then the heaviest first, and when a weight cannot be made the nearest two are named.
    proof: modules/veloqrs/rust/veloqrs/src/strength/loading.rs
  - says: On Android a Garmin watch running Veloq's data field follows the live workout, its presses move the workout on the phone, and the last one can be undone.
    proof: src/features/recording/lib/strengthWatch.ts
  - says: A workout is finished with a name, a rating and an option to save it as a workout, and one line per exercise can be written into the activity's description.
    proof: modules/veloqrs/rust/veloqrs/src/strength/summary.rs
---

A strength session is recorded set by set, not as a clock and a map. Veloq keeps the weight, the reps and the rest for every set, and a heart rate if a sensor is paired.

## Starting

Open **{{label recording.startActivity}}**, choose Weight Training and start it. The start screen offers:

- **{{label strength.recorder.startEmpty}}**.
- **{{label recording.startWithPlan}}**, when your calendar has a strength workout for today.
- **{{label strength.recorder.logPast}}**, a form for a session you did not record live.
- **{{label strength.recorder.import}}**, for a workout file.
- A list of your recent workouts, to start again. Two sessions with the same exercises count as one entry.
- **{{label strength.recorder.savedWorkouts}}**, and **{{label strength.recorder.removedWorkouts}}**, which you can restore. A saved workout can be started and shared from the phone. Renaming or deleting one is done in the linked browser, not on the phone.

{{gallery strength-start history}}

## During the workout

Each exercise has a row for each set: the weight, the reps and a tick. Tap a figure to type it, tap the tick when the set is done. A change to a set carries down to the sets below it that held the same value. The menu on a set marks it a warm-up, a left or right side, or does it next. The menu on an exercise sets its rest, removes it, or groups it with the one above or below.

Two exercises grouped are a **{{label strength.recorder.superset}}**, and three or more are a **{{label strength.recorder.circuit}}**. They alternate set by set, and the rest waits for the end of the round.

An exercise you add brings in the sets from the last session that had it, marked with how long ago, so you start from what you did. A lift new to you starts with one blank set.

{{gallery strength-live-workout mid-set}}

The bar at the bottom names the set in hand. During a rest it counts down, with a button to lengthen or shorten it and one to start the next set.

When you end a set, its sheet shows the count you did and counts down in its confirm button from {{fact recording.setConfirmSeconds}}. Leave it alone and the count is confirmed when the countdown reaches zero. A tap on the sheet stops the countdown, and the set waits for you to confirm it.

{{gallery strength-live-workout resting}}

**{{label strength.focus.open}}** shows one set at a time in large type, with the rest countdown and the muscles worked.

{{gallery strength-focus set}}

{{gallery strength-focus rest}}

On Android, a Garmin watch running Veloq's data field follows the workout with you. It gets the plan when the workout starts and after every change you make on the phone, and a lap press on the watch ticks the set here too. A small watch mark in the header says whether the watch is connected, still waiting for the plan, or no longer answering. **{{label strength.watch.undo}}** takes back the last press from the watch and moves the watch back with it. With no watch, nothing changes.

To keep hearing the watch with the phone locked, Android needs Veloq to have nearby devices. Say no and the watch still follows while Veloq is on screen.

Rest is off until you turn it on. Choose a default under **{{label recording.settings}}**, or set it for one exercise. When a rest ends you get a notification with the next set, on Android and iPhone, so you can leave the screen. On Android a notification can arrive late, because Veloq does not ask for exact alarms.

If you forget to finish, Veloq asks after {{fact recording.forgottenHours}} hours with nothing ticked whether to finish the workout from the time you last did something. Every change is kept as you make it, so closing the app loses nothing.

## Bars and plates

Under **{{label recording.settings}}**, the **{{label strength.equipment.title}}** screen is where you list the bars, plates and fixed dumbbells and kettlebells you have.

{{walk recording-equipment}}

With them listed, the focus view shows which plates go on each side. It uses the fewest plates, then the heaviest first. A weight it cannot make is reported with the nearest one below and above. A barbell lift is offered the barbell before an EZ bar. **{{label strength.equipment.share}}** and **{{label strength.equipment.import}}** move the setup between phones.

## Finishing

Finish shows the duration, the sets, the total volume and the average heart rate if there is one. Give the session a name and a rating, and choose **{{label strength.recorder.saveAsWorkout}}** if you want to start from it again.

Warm-up sets stay out of the saved file and the summary. If you leave **Strength summary** on in the recording settings, one line per exercise is written into the activity's description on intervals.icu, then your own notes.

Sessions upload on the same rules as any recording. See [your first activity](../your-first-activity/). For the rest, plate and limit numbers, see [rest and plates](../advanced/rest-and-plates/).
