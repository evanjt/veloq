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
  - says: A stopped workout left on its review is saved when the watch starts the next one, and one with no set ticked is put aside instead.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/strength/live.rs#start_live_strength_session_with
  - says: A stopped workout saves itself a while after its stop, or once the watch's copy is stored, and one left running is stopped at the last thing done and saved later, never while its review is on screen.
    proof: modules/veloqrs/rust/veloqrs/src/strength/recording.rs#settle_due_lift
  - says: A stopped workout's review offers Start another workout, which saves the stopped one, and a lift that ended with no set ticked waits on the start screen for a day to be logged by hand or discarded.
    proof: modules/veloqrs/rust/veloqrs/src/objects/strength_live.rs#start_data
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

**{{label strength.focus.open}}** shows one set at a time in large type, with the rest countdown and the muscles worked. Its collapse button in the bottom corner, or Back, returns to the full workout with the same set in hand.

{{gallery strength-focus set}}

{{gallery strength-focus rest}}

On Android, a Garmin watch running Veloq's data field follows the workout with you. It gets the plan when the workout starts and after every change you make on the phone, and a lap press on the watch ticks the set here too. A small watch mark in the header says whether the watch is connected, still waiting for the plan, or no longer answering. **{{label strength.watch.undo}}** takes back the last press from the watch and moves the watch back with it. With no watch, nothing changes. A set the watch sends late still counts: it lands in the workout even after you stopped or finished it on the phone, and a workout you discard here is kept out of sight for {{fact recording.watchKeepDays}} days in case the watch has more to say.

Started the next workout on the watch while the last one sat on its review? No harm done. Veloq saves the stopped workout under its usual name, with every set you ticked, and the new one carries on. A stopped workout with no set ticked is put aside rather than saved.

Everything about the link lives on one page: **{{label remoteLink.title}}**, then **{{label garminWatch.title}}** under **{{label remoteLink.groupWatches}}**. The top card names the watch, says where the link stands (connected, plan on its way, plan on the watch, out of reach) and offers the next step when one is needed, such as **{{label garminWatch.action.sendPlanAgain}}**. **{{label garminWatch.sections.title}}** lists what the watch holds and what was sent but not confirmed yet. **{{label garminWatch.syncNow}}** sends the sections the watch is missing and asks it what it holds. **{{label garminWatch.helpTitle}}** folds away the setup steps, the lift screen's install state, a test button and the recent activity of the link.

Veloq cannot add the screen to the watch or start an activity there. Only the watch can, and the Veloq screen is added once for each sport, because a watch keeps data screens per activity. Install the field from Garmin Connect, then for each sport open that activity's settings on the watch, choose Data Screens, add a screen and set one of its fields to the Veloq field. Do it for Strength, then again for Run. Scroll to the screen: it reads Veloq, then your plan or your sections. The Garmin watch page in Veloq marks a sport as set up once the screen has said hello in it, and shows the steps for the others. To remove an old copy, delete the extra screen from that activity's Data Screens. Menu names differ a little between models, so check them against your watch's manual.

To keep hearing the watch with the phone locked, Android needs Veloq to have nearby devices. Say no and the watch still follows while Veloq is on screen.

Rest is off until you turn it on. Choose a default under **{{label recording.settings}}**, or set it for one exercise. When a rest ends you get a notification with the next set, on Android and iPhone, so you can leave the screen. On Android a notification can arrive late, because Veloq does not ask for exact alarms.

Forgot to save? Veloq has you covered. A workout you stopped saves itself {{fact recording.forgottenHours}} hours later, or as soon as your watch's own copy of it arrives. One left running with nothing ticked for {{fact recording.forgottenHours}} hours is stopped at the last thing you did, and saves itself {{fact recording.assumedSaveHours}} hours after that. Nothing saves itself while its review is on screen, a name you typed there is the one it gets, and with the app closed it all happens the next time you open it. Every change is kept as you make it, so closing the app loses nothing.

## Bars and plates

Under **{{label recording.settings}}**, the **{{label strength.equipment.title}}** screen is where you list the bars, plates and fixed dumbbells and kettlebells you have.

{{walk recording-equipment}}

With them listed, the focus view shows which plates go on each side. It uses the fewest plates, then the heaviest first. A weight it cannot make is reported with the nearest one below and above. A barbell lift is offered the barbell before an EZ bar. **{{label strength.equipment.share}}** and **{{label strength.equipment.import}}** move the setup between phones.

## Recording with a watch

A lift can be recorded on this phone and on a watch at the same time. The phone's recording is the session you ran here, with its sets, reps and rest. The watch's recording is the watch's own file, with the readings the watch took, and it reaches Veloq from whichever connected source it came by.

When the two run at once for at least half of the shorter one, Veloq makes them one workout, as [which figure wins](../../sources/advanced/which-figure-wins/) describes. When it does not, pair them yourself. Open the lift on this phone, choose **{{label strength.pairWithWatch}}**, and pick the recording of that day. The phone's sets then replace the watch's sets on the one workout, and the phone's file is kept beside the watch's.

**{{label strength.unpair}}**, in the lift's **{{label activity.places.title}}** list, gives both back as they were: the phone's lift is stored again from its own file, and the watch's sets come back.

A pair made by hand stays paired through later syncs, and a parting stays parted. Veloq does not pair a parted recording again by itself.

The phone's lift is sent to intervals.icu as any recording is. If intervals.icu already holds the watch's copy, nothing more is sent for the phone's lift. Otherwise the lift is sent under the paired workout.

## Finishing

Finish shows the duration, the sets, the total volume and the average heart rate if there is one. Give the session a name.

Not ready to go back to the stopped workout? **{{label strength.recorder.startAnother}}** on the review takes you to the start screen, and starting from there saves the stopped one first. Once another workout runs, going back to the old one is refused, with a line saying why.

A workout that ended with no set ticked is not saved. For a day it waits on the start screen as a line with the time it began, where **{{label strength.recorder.untickedLog}}** opens the form with its length filled in and **{{label strength.recorder.untickedDiscard}}** removes it. After that it goes. One with a heart rate or a ticked warm-up stays in your recordings and is never removed without you asking.

Warm-up sets stay out of the saved file and the summary. If you leave **Strength summary** on in the recording settings, one line per exercise is written into the activity's description on intervals.icu, then your own notes.

Sessions upload on the same rules as any recording. See [your first activity](../your-first-activity/). For the rest, plate and limit numbers, see [rest and plates](../advanced/rest-and-plates/).
