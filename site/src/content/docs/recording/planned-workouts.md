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
  - says: An activity saved from a line is joined to it, and the line's key is never sent with the upload.
    proof: src/features/recording/lib/saveReviewedRecording.ts
  - says: A line holding a strength workout keeps its own copy, taken when the workout was put on it, and starts from that copy, so a later change to the saved workout never alters a line already planned.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/plan_workouts.rs
  - says: A planned strength line such as a lift with sets, reps and weight is read into an exercise, and a line that cannot be read becomes a note.
    proof: modules/veloqrs/rust/veloqrs/src/strength/plan_line.rs
  - says: Routes offered to follow are the athlete's own saved routes for the sport that start near the phone.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/nearby_routes.rs
  - says: A section cannot be followed, only a route.
    proof: src/features/recording/hooks/useNearbyRouteOverlay.ts
---

If you plan your training in intervals.icu, Veloq can start the plan for you. A library with no calendar (files only, Garmin, or a health library) has no planned workouts to offer.

## Starting from a plan

Open **{{label recording.startActivity}}**. Today's planned workouts are listed there. Tap **{{label recording.startWithPlan}}** beside one and the plan is attached. The recording starts in the workout's own sport, unless you picked a different sport on that screen from the same family, cycling or running. So **{{label activityTypes.VirtualRide}}** over a planned ride keeps the plan indoors, and **{{label activityTypes.Treadmill}}** over a planned run does the same. Any other pick, or none, leaves the workout's sport alone, and a sport that is only the default never changes a plan.

{{walk feed-record}}

Veloq copies the plan when you start. If you change the workout in intervals.icu halfway through, the recording keeps the copy it began with. The finished activity is paired with the calendar event when it uploads.

## Starting from a line of your week plan

The sessions and races of your own week plan for today, and the ones on no day, are listed under the calendar's workouts with the same **{{label recording.startWithPlan}}**. A note, time away or a target is something to read, not to start, so it never is. A line holding a strength workout starts from its own copy of it, taken when you put the workout on the line, so changing or deleting the saved workout later never touches a line already planned. A copied session starts from its sets, and any other line starts a plain recording of its sport, or of the sport you picked from the same family, as above. When you save, the activity is joined to the line, and a line already recorded from is not offered again. Discarding the recording leaves the line as it was. The line is never sent to intervals.icu: only a calendar workout is paired with the upload.

### Steps in a line

When the words of a line read as steps for its sport, such as `4x8min hard, 2min easy`, the sheet lists the steps with their times and distances under the text, beside **Follow these steps**. The switch is off for a new line. With it on, a recording started from the line runs those steps like a calendar workout's. A line whose words do not read as steps, a saved strength workout, and a sport with no reading stay as text, and show neither the list nor the switch. Changing the words so they read differently turns the yes off.

## How the steps run

- A timed step counts down on the moving clock, so a pause does not eat into it.
- A step set by distance ends when you have covered it.
- A step with neither waits until you tap **Next step**.
- A target shows as the plan wrote it, and for power and heart rate the real figure from your threshold sits beside it, such as `75% FTP (180 W)`. A pace target stays as written.

A step change is shown on the recording screen. It is not spoken, buzzed or shown on the lock screen, and it does not close a lap.

## A planned strength session

A planned strength workout is read line by line. A line like `Squat 3x10 40 kg rest 90s` becomes an exercise with three sets of ten, forty kilograms and a ninety second rest. A range such as `3x8-12` plans the lower number. A line Veloq cannot read is kept as a note, so nothing is lost. [Strength workouts](../strength-workouts/) says how the session is recorded.

## Following a saved route

On the record screen, tap a route line on the map, or choose **{{label recording.routeOverlay.title}}**. Veloq offers your own saved routes for that sport that start near you, then **{{label recording.routeOverlay.allRoutes}}**. Nothing is followed until you choose one, and a section cannot be followed.

While you follow, the screen shows the distance left. The next turn is shown ahead of time, and going off the route is shown as it happens, with one vibration on Android. The turn cues stay on the screen. [Following a route](../../routes-and-sections/following-a-route/) has the rules for on, off and back.
