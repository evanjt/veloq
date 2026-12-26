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
  - says: A lift the watch pauses shows how far in it paused and your sets, can be finished at the pause or resumed on the phone, and offers to finish once the watch has gone quiet.
    proof: src/features/recording/components/StrengthWatchPaused.tsx
  - says: The watch sheet names the watch, says when it was last heard and whether the plan is on it, and offers the fix, such as sending the plan again, when something is wrong.
    proof: src/features/recording/components/StrengthWatchSheet.tsx
  - says: A strength entry of today's plan, or one on any day of this week, that holds sets and is not yet answered heads the watch's start list, and a lift begun from it uses the entry's own sets and answers the entry when finished.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/strength/watch_link.rs
  - says: A stopped workout left on its review is saved when the watch starts the next one, and one with no set ticked is put aside instead.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/strength/live.rs#start_live_strength_session_with
  - says: A stopped workout saves itself a while after its stop, or once the watch's copy is stored, and one left running is stopped at the last thing done and saved later, never while its review is on screen.
    proof: modules/veloqrs/rust/veloqrs/src/strength/recording.rs#settle_due_lift
  - says: A stopped workout's review offers Start another workout, which saves the stopped one, and a lift that ended with no set ticked waits on the start screen for a day to be logged by hand or discarded.
    proof: modules/veloqrs/rust/veloqrs/src/objects/strength_live.rs#start_data
  - says: A watch press lands on the set it was made for after sets are added or removed on the phone, and of one set changed on both, the later change to its reps or weight stands.
    proof: modules/veloqrs/rust/veloqrs/src/strength/watch_link/apply.rs#take_press
  - says: A workout is finished with a name, and one line per exercise can be written into the activity's description.
    proof: modules/veloqrs/rust/veloqrs/src/strength/summary.rs
  - says: On a lift this phone recorded, the page lists the recordings of that day from elsewhere to pair with.
    proof: src/features/activity/components/LiftPairingControl.tsx#LiftPairingControl
  - says: A paired lift's Where it is list says its sources are linked as one activity and unpairs it, or says why it cannot be unpaired.
    proof: src/features/activity/components/ActivityPlaces.tsx#ActivityPlacesList
  - says: Pairing puts the phone's session, sets and sources onto the watch's recording, keeps the phone's file beside the watch's, and the phone's own row goes.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/lift_pairing.rs#pair_lift
  - says: The watch's sets are set aside when the phone's sets replace them, so parting gives them back.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/lift_pairing.rs#set_aside_partner_sets
  - says: Unpairing stores the phone's side again from its own file, and the row keeps the rest.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/lift_pairing.rs#part_lift
  - says: A pair made or parted by hand is kept through later syncs, and a recording parted from its pair is not paired again by Veloq.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/lift_pairing.rs#holds_parted
  - says: When intervals.icu already holds the watch's copy, the phone's lift upload is closed as landed and nothing is sent; otherwise it is owed under the paired workout.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/ride_uploads.rs#settle_on_join
  - says: When the watch's file holds finished sets after every set the phone has, the lift's page asks once whether to keep the phone's sets or add the watch's with blank reps, and the answer is kept.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/lift_pairing.rs#watch_question_of
---

A strength session is recorded set by set, not as a clock and a map. Veloq keeps the weight, the reps and the rest for every set, and a heart rate if a sensor is paired.

## Starting

Open **{{label recording.startActivity}}**, choose Weight Training and start it. The start screen offers:

- **{{label strength.recorder.startEmpty}}**.
- **{{label strength.build.title}}**, which saves a workout without starting one. See below.
- **{{label recording.startWithPlan}}**, when your calendar has a strength workout for today.
- **{{label strength.recorder.logPast}}**, a form for a session you did not record live.
- **{{label strength.recorder.import}}**, for a workout file.
- A list of your recent workouts, to start again. Two sessions with the same exercises count as one entry.
- **{{label strength.recorder.savedWorkouts}}**, and **{{label strength.recorder.removedWorkouts}}**, which you can restore. A saved workout can be started and shared from the phone. Renaming or deleting one is done in the linked browser, not on the phone.

{{gallery strength-start history}}

## Building a workout

**{{label strength.build.title}}** lists your exercises in order. Each exercise has its sets, and a tap on a set opens its reps or time, weight and warm-up on a keypad. **{{label strength.recorder.addExercise}}** opens the exercise picker. Two buttons move an exercise up or down, and **{{label strength.recorder.groupWithNext}}** makes it a group with the next one. The rest after an exercise, or after its group, has its own stepper. Nothing needs a drag.

Every set you build is a planned set. Nothing is done until you do it. A saved workout needs a name, and it appears under **{{label strength.recorder.savedWorkouts}}**.

The same page opens from a plan entry on a Weight Training day: **{{label weekPlan.buildWorkout}}** builds the entry's own copy, and **{{label strength.build.saveForReuse}}** also keeps it as a saved workout. Changing a saved workout later never changes an entry that was built from it. The entry's time stays blank unless you type it, since Veloq does not work one out from the sets.

## During the workout

Each exercise has a row for each set: the weight, the reps and a tick. Tap a figure to type it, tap the tick when the set is done. A change to a set carries down to the sets below it that held the same value. The menu on a set marks it a warm-up, a left or right side, or does it next. The menu on an exercise sets its rest, removes it, or groups it with the one above or below.

Two exercises grouped are a **{{label strength.recorder.superset}}**, and three or more are a **{{label strength.recorder.circuit}}**. They alternate set by set, and the rest waits for the end of the round.

An exercise you add brings in the sets from the last session that had it, marked with how long ago, so you start from what you did. A lift new to you starts with one blank set.

{{gallery strength-live-workout mid-set}}

The bar at the bottom names the set in hand. During a rest it counts down, with a button to lengthen or shorten it and one to start the next set.

When you end a set, its sheet shows the count you did and counts down in its confirm button from {{fact recording.setConfirmSeconds}}. Leave it alone and the count is confirmed when the countdown reaches zero. A tap on the sheet stops the countdown, and the set waits for you to confirm it.

{{gallery strength-live-workout resting}}

**{{label strength.focus.open}}** shows one set at a time in large type, with the rest countdown and the muscles worked. Its collapse button in the bottom corner, or Back, returns to the full workout with the same set in hand.

{{gallery strength-focus set}}

{{gallery strength-focus rest}}

On Android, a Garmin watch running Veloq's data field follows the workout with you. It gets the plan when the workout starts and after every change you make on the phone, and a lap press on the watch ticks the set here too. A small watch mark in the header says whether the watch is connected, still waiting for the plan, or no longer answering. **{{label strength.watch.undo}}** takes back the last press from the watch and moves the watch back with it. With no watch, nothing changes. A set the watch sends late still counts: it lands in the workout even after you stopped or finished it on the phone, and a workout you discard here is kept out of sight for {{fact recording.watchKeepDays}} days in case the watch has more to say. Each press finds the set it was made for, even if you added or removed sets here in the meantime. Change the same set's reps or weight on both and the later change wins.

The header holds the clock and the sets done. With a heart rate coming in, it also shows the latest reading beside a trace of the last few minutes.

{{gallery strength-live-header heart-rate}}

Tap the watch mark to open **{{label strength.watch.sheet.title}}**. It names the watch, says how long ago Veloq last heard from it, and says whether the plan is on the watch or still on its way. When something is wrong, a button offers the fix, such as sending the plan again. A row at the bottom opens the Garmin watch page.

{{gallery strength-watch-sheet plan-on-watch}}

{{gallery strength-watch-sheet plan-on-its-way}}

Pause the lift on the watch and the phone follows. The screen gives way to **{{label strength.recorder.pausedOnWatch}}**, with how far into the lift it paused and your sets as they stood. **{{label strength.recorder.resumePaused}}** hands the lift back to the phone. **{{label strength.recorder.finishPaused}}** goes on to the review, which ends the lift at the pause. If the watch then goes quiet, Veloq offers to finish the lift at the time it paused.

{{gallery strength-watch-paused paused}}

{{gallery strength-watch-paused offer}}

Planned a strength session for today, or for any day this week? With no lift running, it heads the watch's start list, straight after the empty lift, marked Today or Any day. Start it there and the lift runs from the entry's own sets, then answers the entry when you finish it. Discard the lift and the entry stays open. An entry that is only words has no sets, so it is not listed. One you answered or deleted since the list went out starts nothing, and the watch gets the list again.

Started the next workout on the watch while the last one sat on its review? No harm done. Veloq saves the stopped workout under its usual name, with every set you ticked, and the new one carries on. A stopped workout with no set ticked is put aside rather than saved.

Everything about the link lives on one page: **{{label remoteLink.title}}**, then **{{label garminWatch.title}}** under **{{label remoteLink.groupWatches}}**. The top card names the watch, says where the link stands (connected, plan on its way, plan on the watch, out of reach) and offers the next step when one is needed, such as **{{label garminWatch.action.sendPlanAgain}}**. **{{label garminWatch.sections.title}}** lists what the watch holds and what was sent but not confirmed yet. **{{label garminWatch.syncNow}}** sends the sections the watch is missing and asks it what it holds. **{{label garminWatch.helpTitle}}** folds away the setup steps, the lift screen's install state, a test button and the recent activity of the link.

The Veloq screen is added on the watch, once for each sport. The steps are on [The Garmin watch](../garmin-watch/).

To keep hearing the watch with the phone locked, Android needs Veloq to have nearby devices. Say no and the watch still follows while Veloq is on screen.

Rest is off until you turn it on. Choose a default under **{{label recording.settings}}**, or set it for one exercise. When a rest ends you get a notification with the next set, on Android and iPhone, so you can leave the screen. On Android a notification can arrive late, because Veloq does not ask for exact alarms.

Forgot to save? Veloq has you covered. A workout you stopped saves itself {{fact recording.forgottenHours}} hours later, or as soon as your watch's own copy of it arrives. One left running with nothing ticked for {{fact recording.forgottenHours}} hours is stopped at the last thing you did, and saves itself {{fact recording.assumedSaveHours}} hours after that. Nothing saves itself while its review is on screen, a name you typed there is the one it gets, the plan entry you chose there is the one it answers, and with the app closed it all happens the next time you open it. Every change is kept as you make it, so closing the app loses nothing.

## Bars and plates

Under **{{label recording.settings}}**, the **{{label strength.equipment.title}}** screen is where you list the bars, plates and fixed dumbbells and kettlebells you have.

{{walk recording-equipment}}

With them listed, the focus view shows which plates go on each side. It uses the fewest plates, then the heaviest first. A weight it cannot make is reported with the nearest one below and above. A barbell lift is offered the barbell before an EZ bar. **{{label strength.equipment.share}}** and **{{label strength.equipment.import}}** move the setup between phones.

## Recording with a watch

A lift can be recorded on this phone and on a watch at the same time. The phone's recording is the session you ran here, with its sets, reps and rest. The watch's recording is the watch's own file, with the readings the watch took, and it reaches Veloq from whichever connected source it came by.

When the two run at once for at least half of the shorter one, Veloq makes them one workout, as [which figure wins](../../sources/advanced/which-figure-wins/) describes. When it does not, pair them yourself. Open the lift on this phone, choose **{{label strength.pairWithWatch}}**, and pick the recording of that day. The phone's sets then replace the watch's sets on the one workout, and the phone's file is kept beside the watch's.

**{{label strength.unpair}}**, in the lift's **{{label activity.places.title}}** list, gives both back as they were: the phone's lift is stored again from its own file, and the watch's sets come back.

A pair made by hand stays paired through later syncs, and a parting stays parted. Veloq does not pair a parted recording again by itself.

A lift your watch followed waits for the watch's copy to arrive through intervals.icu before the phone's file is sent. If the copy arrives, nothing more is sent for the phone's lift. If a day passes with none, Veloq looks at that day on intervals.icu once. A lift of the same session there is kept and nothing is sent. Otherwise the phone's lift is sent under the paired workout, and so is each later lift until a watch copy next arrives. While it waits, the lift's **{{label activity.places.title}}** list reads "Waiting for your watch's copy". **Upload now** skips the wait. A lift no watch followed is sent at once.

A watch can hold a set your phone never heard, such as one done after the last press. When its file has finished sets after every set the phone has, the lift's page asks once: **{{label strength.watchQuestion.keep}}** or **{{label strength.watchQuestion.add}}**. Adding puts each set in with its time and the reps blank, for you to fill in. Your answer is kept for that file, so Veloq does not ask again, even after an unpair and a pair.

## Finishing

Finish shows the duration, the sets, the total volume and the average heart rate if there is one. Give the session a name.

Not ready to go back to the stopped workout? **{{label strength.recorder.startAnother}}** on the review takes you to the start screen, and starting from there saves the stopped one first. Once another workout runs, going back to the old one is refused, with a line saying why.

A workout that ended with no set ticked is not saved. For a day it waits on the start screen as a line with the time it began, where **{{label strength.recorder.untickedLog}}** opens the form with its length filled in and **{{label strength.recorder.untickedDiscard}}** removes it. After that it goes. One with a heart rate or a ticked warm-up stays in your recordings and is never removed without you asking.

Warm-up sets stay out of the saved file and the summary. If you leave **Strength summary** on in the recording settings, one line per exercise is written into the activity's description on intervals.icu, then your own notes.

Sessions upload on the same rules as any recording. See [your first activity](../your-first-activity/). For the rest, plate and limit numbers, see [rest and plates](../advanced/rest-and-plates/).
