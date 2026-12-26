---
title: The Garmin watch
description: Putting the Veloq screen on a Garmin watch, the plan the watch holds, following a workout step by step, and what an iPhone can do instead.
sidebar:
  order: 6
claims:
  - says: The Veloq screen is added to each sport's data screens on the watch, once for each sport, and Veloq cannot add it or start an activity there.
    proof: src/features/settings/components/GarminWatchPage.tsx
  - says: The watch holds the open sessions and races of the next days, today the first, up to a most, the dated ones before the ones for any day.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/watch_plan.rs#MOST_ENTRIES
  - says: The watch holds entries only for a window of days from today, today the first.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/watch_plan.rs#WINDOW_DAYS
  - says: The watch lists entries by its own date, so tomorrow's entry becomes today's with no phone near.
    proof: watch/garmin/source/PlanStore.mc#todayText
  - says: The activity menu on the watch lists the plan entries for the open activity's sport, and picking one follows it.
    proof: watch/garmin/source/LiftMenu.mc#plan
  - says: A LAP press moves a followed workout to its next step, and a step with no time or distance waits for it.
    proof: watch/garmin/source/LiftField.mc#onTimerLap
  - says: A followed step runs on the activity's timer, which stops with a pause, and the screen reads Paused.
    proof: watch/garmin/source/WorkoutScreen.mc#head
  - says: The step buzz is the phone's Vibrate at each step setting, sent to the watch with the plan.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/watch_plan.rs#current_settings
  - says: The plan goes to the watch only while the Plan on the watch switch is on, and turning it off makes the watch drop what it held.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/watch_plan.rs#plan_on
  - says: The watch writes the followed entry's handle into the activity, and an activity that names one open entry is joined to it as a recording, and with none or two it is left unpaired.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/plan_pairs.rs#join_named
  - says: An iPhone does not send the plan to the Veloq screen, and with the exchange on intervals.icu can send workouts to a watch it supports.
    proof: src/features/settings/components/PlanSettingsPage.tsx
---

A Garmin watch can follow your plan with Veloq. The Veloq screen is a data field on the watch's own activity screens, so Garmin records the activity as it always does. Veloq's part is the plan, the steps and the sections on the screen. The link needs an Android phone. If you have an iPhone, skip to [On an iPhone](#on-an-iphone).

The lift side of the watch, with its sets and its rest, is in [Strength workouts](../strength-workouts/). It is not repeated here.

## Adding the screen

Veloq cannot add the screen to the watch or start an activity there. Only the watch can. Install the field from Garmin Connect. A watch keeps data screens for each activity, so add the Veloq screen once for each sport you want it in:

1. On the watch, open the activity (Strength, Run or Bike) and its settings.
2. Choose Data Screens, then add a screen.
3. Set one of its fields to the Veloq field.
4. Start the activity and scroll to that screen. It reads Veloq, then your plan.

Do it for Strength, then Run, then Bike. Menu names differ a little between models, so check them against your watch's manual. Open **{{label remoteLink.title}}**, then **{{label garminWatch.title}}**, and a sport reads as set up once its screen has said hello.

{{walk settings-linked-devices}}

## What the watch holds

The watch holds the open sessions and races of the next {{fact recording.watchPlanDays}} days, today included, up to {{fact recording.watchPlanEntries}} entries. Dated entries come first and entries for any day last. Notes and time away never go.

The watch keeps its own date. With no phone near, tomorrow's entries still become today's when the day turns, so the list stays right in the morning.

The plan goes to the watch only with **{{label garminWatch.watchPlan.switch}}** on. The page shows what the watch confirmed, and whether a newer version waits. Turn the switch off and the watch drops what it held.

## Following an entry

Open an activity on the watch, then its menu, and choose **Plan**. The list holds the entries for that activity's sport, today's first. Pick one and the screen follows its steps.

- A timed step runs on the activity's timer, and a distance step on distance. A step with neither waits for you.
- LAP moves to the next step. On a step that waits, LAP is how it ends.
- Pause the activity and the step clock stops with it. The screen reads Paused.
- The menu can skip a step, go back one or stop following.

Garmin records the activity. Veloq does not.

## When the activity comes back

The watch writes the entry you followed into the activity. When the activity reaches Veloq it is joined to that entry, and the entry reads as done. If the entry cannot be found, or two match, nothing is joined and the activity stays unpaired. Give it to an entry yourself, as [Planned workouts](../planned-workouts/) describes.

## Choosing the sections

**{{label garminWatch.sections.listTitle}}** on the **{{label garminWatch.title}}** page lists the sections the watch holds, each with its best time. A row says when a newer best waits to go to the watch. Each row has **{{label garminWatch.sections.alwaysInclude}}** and **{{label garminWatch.sections.leaveOut}}**. A section you always include is sent first. A section you leave out is never sent. Tap the choice again to hand the section back to Veloq. Your choices are kept in a backup and cleared on sign-out.

## Settings

Three settings sit on the **{{label garminWatch.title}}** page under **{{label garminWatch.settings.title}}**. The watch reads **{{label garminWatch.settings.waiting}}** until it confirms each one.

- **{{label garminWatch.settings.show_sections}}** turns sections on or off during runs.
- **{{label garminWatch.settings.buzz_finish}}** buzzes the watch at a finish.
- **{{label garminWatch.settings.buzz_rest}}** buzzes the watch when a rest ends.

Two more settings sit elsewhere.

- **{{label garminWatch.watchPlan.switch}}** is on the **{{label garminWatch.title}}** page, and sends the plan to the watch.
- **{{label planReminder.vibrateSwitch}}** is on the **{{label planReminder.pageTitle}}** page. It buzzes the watch at each step, and the phone too.

## Keeping it up to date

**{{label garminWatch.watchPlan.updates}}.** That is how it works today: the watch hears the phone when an activity is open. Veloq does not promise that a watch screen left closed is updated.

## On an iPhone

The plan does not go to the Veloq screen on the watch, which needs an Android phone. With the exchange on, intervals.icu can send workouts to a watch it supports. That is set on intervals.icu. The **{{label planReminder.pageTitle}}** page says so, and holds the exchange switch.

{{walk settings-plan-exchange}}
