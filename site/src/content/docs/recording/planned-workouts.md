---
title: Planned workouts and routes
description: Starting a workout from your intervals.icu calendar, how the steps run, and following a saved route while you record.
sidebar:
  order: 4
claims:
  - says: Planned workouts come from the intervals.icu calendar, and the record screen lists today's.
    proof: src/features/recording/components/RecordScreen.tsx
  - says: The plan is copied when the recording starts, and later changes to the calendar do not alter it.
    proof: src/features/recording/hooks/useInitRecordingEffect.ts
  - says: A timed step runs on the moving clock, a distance step on distance, and a step with neither waits for the athlete.
    proof: src/features/recording/lib/planFollow.ts
  - says: A target is shown in the plan's own units, with the figure worked out from the athlete's threshold beside it for power and heart rate.
    proof: src/features/recording/lib/planFollow.ts
  - says: The record screen also lists the sessions and races of your own week plan for today and the ones on no day, never a note, time away or a target, and a line already recorded from is not offered again.
    proof: src/features/recording/lib/recordEntry.ts
  - says: A line of a running, riding or swimming line whose words read as timed or distance steps, such as 4x8min hard, 2min easy, shows those steps in its sheet beside a switch, off for a new line, and a recording started from the line follows them only once the switch is on.
    proof: src/features/fitness/screens/PlanLineSheet.tsx
  - says: A target typed in a line's steps, such as 95-100% on a cycling workout, becomes the step's target, converted by the threshold stored for the sport, and with none stored the percentage stands alone.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/plan_steps.rs
  - says: An activity saved from a line is joined to it, and with Keep my plan in step off the line is never sent, and only a calendar workout's number goes with the upload.
    proof: src/features/recording/lib/saveReviewedRecording.ts
  - says: A line holding a strength workout keeps its own copy, taken when the workout was put on it, and starts from that copy, so a later change to the saved workout never alters a line already planned.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/plan_workouts.rs
  - says: A planned strength line such as a lift with sets, reps and weight is read into an exercise, and a line that cannot be read becomes a note.
    proof: modules/veloqrs/rust/veloqrs/src/strength/plan_line.rs
  - says: The plan entry chosen in a strength review is kept with the session, and a session saved by itself answers that entry.
    proof: modules/veloqrs/rust/veloqrs/src/strength/recording.rs
  - says: An open session or race of today or a past day can be given an activity afterwards, from its day, and the choice can be changed or removed with one Undo.
    proof: src/features/fitness/lib/weekPlanSheet.ts
  - says: A saved recording keeps when each followed step began and ended, in the saved activity's time, moved with the review's trim as laps are, and a step the trim took whole is dropped.
    proof: src/features/recording/lib/savedLaps.ts#rebaseSteps
  - says: A step log too long to keep loses its words first, and one too long even then is not kept, while the activity is saved.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/plan_step_logs.rs#bounded_body
  - says: An activity's page shows the plan entry it answers under its labels, and its menu adds it to an entry, changes its entry, adds a new entry from it, or says it is in no plan.
    proof: src/features/fitness/lib/activityPlan.ts
  - says: Routes offered to follow are the athlete's own saved routes for the sport that start near the phone.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/nearby_routes.rs
  - says: A section cannot be followed, only a route.
    proof: src/features/recording/hooks/useNearbyRouteOverlay.ts
---

If you plan your training in intervals.icu, Veloq can start the plan for you. A library with no calendar (files only, Garmin, or a health library) has no planned workouts to offer, but your own plan still works. Writing it is on [planning your training](../../fitness/planning/).

## Starting from a plan

Open **{{label recording.startActivity}}**. Today's planned workouts are listed there. Tap **{{label recording.startWithPlan}}** beside one and the plan is attached. The recording starts in the workout's own sport, unless you picked a different sport on that screen from the same family, cycling or running. So **{{label activityTypes.VirtualRide}}** over a planned ride keeps the plan indoors, and **{{label activityTypes.Treadmill}}** over a planned run does the same. Any other pick, or none, leaves the workout's sport alone, and a sport that is only the default never changes a plan.

{{walk feed-record}}

Veloq copies the plan when you start. If you change the workout in intervals.icu halfway through, the recording keeps the copy it began with. The finished activity is paired with the calendar event when it uploads.

## Starting from a line of your week plan

A new run, ride or swim line can take steps from **{{label weekPlan.buildSteps}}** before it is saved. Change the steps of a saved workout and Veloq lists the coming entries that hold a copy, a switch each. Switch on the ones that should take the change and press apply. One Undo puts them back. Copies you have since edited, and days already gone, are not listed.

The sessions and races of your own week plan for today, and the ones on no day, are listed under the calendar's workouts with the same **{{label recording.startWithPlan}}**. A note, time away or a target is something to read, not to start, so it never is. A line holding a strength workout starts from its own copy of it, taken when you put the workout on the line, so changing or deleting the saved workout later never touches a line already planned. A copied session starts from its sets, and any other line starts a plain recording of its sport, or of the sport you picked from the same family, as above. When you save, the activity is joined to the line, and a line already recorded from is not offered again. Discarding the recording leaves the line as it was. The line stays in Veloq unless you turn on **{{label planExchange.switch}}** on the **{{label planReminder.pageTitle}}** page. With it on, the line is sent with its day, sport, words, time, distance, steps and note, and the pairing can go too. With it off, only a calendar workout's number goes with the upload, as it did before. See [exchanging plans](../../sources/exchanging-plans/).

## Choosing the entry a recording answers

The review of a recording has a **{{label recording.plan.row}}** row when the recording came from an entry, or this week holds an open one. It shows the entry, or **{{label recording.plan.choose}}**. Tap it to pick another open entry of the week, own or from the calendar, or **{{label recording.plan.none}}**. It never asks and never holds Save. The choice is stored in Veloq at once, with no network, so the entry reads as done straight away. The calendar workout's number goes to intervals.icu with the upload only when the entry answered is the workout you started from. Any other choice, or none, sends no number. None after starting from an entry leaves the activity in no plan, so the calendar's own pairing does not bring it back.

### Steps in a line

When the words of a line read as steps for its sport, such as `4x8min hard, 2min easy`, the sheet lists the steps with their times and distances under the text, beside **Follow these steps**. The switch is off for a new line. With it on, a recording started from the line runs those steps like a calendar workout's. A line whose words do not read as steps, a saved strength workout, and a sport with no reading stay as text, and show neither the list nor the switch. Changing the words so they read differently turns the yes off.

A target in the words becomes the step's target. So `4x8min @ 95-100%, 2min easy` on a cycling workout follows four 8 minute steps at 95 to 100 % of FTP, and the recording shows the step bar. Veloq reads `% FTP`, watts, a power zone, `% LTHR`, `% max HR`, bpm, a heart rate zone and a pace such as `4:30/km`. A percentage or zone with no measure named is power, and only on a cycling workout. A percentage is turned into watts or bpm by the threshold stored for the sport. With none stored, the percentage stands alone. Words naming two targets, or one Veloq cannot place, stay words. <!-- figure: an example of a line's words, not a stored figure -->

## Giving an activity to an entry afterwards

Open the entry's day from the Plan screen. A session or race of today or an earlier day with no activity shows **{{label weekPlan.chooseActivity}}**. Tap it and pick from the list. The activities of the entry's own day come first, then the nearest days, and the arrows step the list a week. Nothing is picked for you. One tap on a row gives the activity to the entry and closes the list.

An activity already on another entry says so on its row, and taking it moves it: the notice names the entry it came from. Once an entry has an activity, its menu offers **{{label weekPlan.changeActivity}}**, **{{label weekPlan.addAnotherActivity}}** and **{{label weekPlan.removeActivity}}**, each one change with one Undo. Removing an activity that intervals.icu paired leaves it in no plan, so the next sync does not bring it back. A pair made by intervals.icu says **{{label weekPlan.pairedOnSource}}**. It works the same on your own entries and on workouts and races received from the calendar, and nothing is sent to intervals.icu. An activity on another day stays on its own day. Only the entry shows it as done.

## Choosing the entry from the activity

An activity that answers a plan entry shows a **{{label weekPlan.planRow}}** row under its labels, with the entry's name and day. Tap it to open that day. Without an entry the page draws nothing and suggests nothing.

The activity's menu has **{{label weekPlan.addToPlan}}**, or **{{label weekPlan.changePlanEntry}}** when it has an entry. The list shows the week's entries with the activity's own day first, and the arrows step the week. An entry that already has an activity says so, and this one is added beside it. At the foot, **{{label weekPlan.newFromActivity}}** takes the activity's day, sport and name and leaves the planned time and distance blank. **{{label weekPlan.notInPlan}}** shows only when the activity has an entry. Each choice is one change with one Undo.

## How the steps run

- A timed step counts down on the moving clock, so a pause does not eat into it.
- A step set by distance ends when you have covered it.
- A step with neither waits until you tap **{{label recording.workoutNext}}**. The guide says **{{label recording.workoutPressNext}}** beside the step, and shows no countdown.
- A ramp shows the target you have reached, so halfway through a ramp from 100 to 200 W the guide reads 150 W.
- A target shows as the plan wrote it, and for power and heart rate the real figure from your threshold sits beside it, such as `75% FTP (180 W)`. A pace target stays as written.

When you save, Veloq keeps when each step began and ended with the activity, and its charts tab shows them under **{{label activityDetail.planSteps.title}}**. See [inside an activity](../../activities-and-the-map/inside-an-activity/). A trim in the review moves the steps with it, as it moves the laps, and a step trimmed away whole is gone. A step you never reached stays in the list as **{{label activityDetail.planSteps.notReached}}**. A very long plan keeps its steps without their words, and one too long even then keeps none. The activity is saved either way.

A step change is shown on the recording screen. The lock screen shows the current step, its target and the time or distance left, such as `Step 3 of 8 · 250–270 W · 2:40 left`: on Android in the notification, on an iPhone on the Live Activity. A step set by neither time nor distance says it is waiting for you. A step change is not spoken. Each step that ends closes a lap at its own boundary, so the laps match the plan. Your phone buzzes once at each change only when you turn on Vibrate at each step on the Training plan page, which is off until you do.

## Sharing the steps as a workout file

Open a saved line of your week plan that reads as steps, and **{{label weekPlan.shareFit}}** sends them as a FIT workout file, which an app or device that reads workout files can open. Percentages of a threshold are turned into watts or beats a minute from your stored thresholds. A target the file cannot hold is left out, and the sheet says which step lost what above the button: a ramp is kept as its range, a range of zones as its first zone, a percentage with no stored threshold is dropped, and notes past the field are cut. Edit the line and save it before sharing, since the file is made from the saved line.

## A planned strength session

A planned strength workout is read line by line. A line like `Squat 3x10 40 kg rest 90s` becomes an exercise with three sets of ten, forty kilograms and a ninety second rest. A range such as `3x8-12` plans the lower number. A line Veloq cannot read is kept as a note, so nothing is lost. [Strength workouts](../strength-workouts/) says how the session is recorded.

The review of a strength session has the same **{{label recording.plan.row}}** row, under its name. The choice is kept with the session, so a session that saves itself, after a new start or after a long wait, answers the entry you chose there.

## Following a saved route

On the record screen, tap a route line on the map, or choose **{{label recording.routeOverlay.title}}**. Veloq offers your own saved routes for that sport that start near you, then **{{label recording.routeOverlay.allRoutes}}**. Nothing is followed until you choose one, and a section cannot be followed.

While you follow, the screen shows the distance left. The next turn is shown ahead of time, and going off the route is shown as it happens, with one vibration on Android. The turn cues stay on the screen. [Following a route](../../routes-and-sections/following-a-route/) has the rules for on, off and back.
