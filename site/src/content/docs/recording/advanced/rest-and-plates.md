---
title: Rest and plates
description: How a rest time is chosen and counted in a live strength workout, how a forgotten workout is spotted, and how Veloq chooses plates for a weight.
sidebar:
  order: 3
claims:
  - says: A rest is off until you set one, and the menu lists a set of presets plus any stored value that is not among them.
    proof: src/features/recording/lib/strengthRest.ts#restOptions
  - says: A default rest is applied to an exercise when it is added, from the one set in Recording settings.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/strength/live.rs#take_default_rest
  - says: The rest steps by a fixed number of seconds while it runs.
    proof: modules/veloqrs/rust/veloqrs/src/strength/weight.rs#step_sizes
  - says: A workout started from an old session takes the median rest between its sets, rounded to a step and held within a range.
    proof: modules/veloqrs/rust/veloqrs/src/strength/live_edit/from_rows.rs#inferred_rest
  - says: Lifts done in turn with a short median rest between them are brought back as a superset.
    proof: modules/veloqrs/rust/veloqrs/src/strength/live_edit/from_rows.rs#SUPERSET_REST_SECS
  - says: Grouped lifts alternate set by set, and the rest waits for the end of the round.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/strength/live.rs
  - says: After a time with nothing ticked the workout is stopped at its last activity, and saved later.
    proof: modules/veloqrs/rust/veloqrs/src/strength/live_edit.rs#FORGOTTEN_AFTER_SECS
  - says: The end of a rest is a scheduled notification with the system's default sound, and a timer presents it when the app is in front.
    proof: src/features/recording/lib/liveActivity/restAlert.ts#notificationRestAlertPort
  - says: Weight steps are 2 kg for dumbbells and kettlebells, 2.5 kg for other equipment, and 5 lb.
    proof: modules/veloqrs/rust/veloqrs/src/strength/weight.rs#step_sizes
  - says: Weights are compared in whole micrograms, within a tolerance that absorbs a pound conversion.
    proof: modules/veloqrs/rust/veloqrs/src/strength/loading.rs#ROUNDING
  - says: A fixed dumbbell or kettlebell that is the weight asked for is used before any plates.
    proof: modules/veloqrs/rust/veloqrs/src/strength/loading.rs#load
  - says: A lift takes the bars of its own kind first, the lightest first, and a later kind only when no bar of an earlier one can make the weight.
    proof: modules/veloqrs/rust/veloqrs/src/strength/loading.rs#bar_kinds
  - says: Of the ways to make a weight, the one with the fewest plates is chosen, then the one with the heavier plates first.
    proof: modules/veloqrs/rust/veloqrs/src/strength/loading.rs#beats
  - says: Plates are shared by every side loaded at once, so two dumbbells share them over four sides.
    proof: modules/veloqrs/rust/veloqrs/src/strength/loading.rs#load
  - says: A weight the setup cannot make is answered with the nearest weights below and above.
    proof: modules/veloqrs/rust/veloqrs/src/strength/loading.rs#Loading
---

This page is about the numbers behind two things in a live strength workout: the rest between sets, and the plates on the bar.

## Rest

### Setting one

A rest is **off** until you set it. For one exercise, or one group of exercises, the menu offers {{fact recording.restPresetsSeconds}} seconds, where 0 is off. A stored value that is not on the list is added to it. While a rest runs you can change it in steps of 15 s. <!-- figure: the rest step of step_sizes in strength/weight.rs, a match arm no fact reader takes -->

A default rest lives under **{{label recording.settings}}**, **{{label strength.equipment.group}}**, and is given to each exercise as you add it.

### Rest read from an old workout

When you start from a previous session, Veloq works out the rest you took from the gaps it can see between your sets. It takes the **median**, rounds it to a step of {{fact recording.inferredRestStepSeconds}} s, and holds it between {{fact recording.inferredRestSeconds.min}} and {{fact recording.inferredRestSeconds.max}} s. With no gap to read it leaves the rest unset.

Two lifts done in turn, with a median rest between them under {{fact recording.supersetRestSeconds}} s, come back as a **superset** rather than two separate exercises.

### Grouped lifts

Lifts in a superset or a circuit alternate set by set. The rest waits for the end of the round, not between the lifts inside it.

### A workout you forgot

If {{fact recording.forgottenHours}} hours pass since the latest of the start, the last set ticked and the start of a rest, Veloq stops the workout at that latest moment, so a workout left running does not record a day. It saves itself {{fact recording.assumedSaveHours}} hours after that moment, never while its review is on screen.

### The rest alert

The end of a rest is an ordinary scheduled notification titled **{{label strength.nowBar.restOver}}**, with the system's default sound. While the app is alive, a timer presents the alert itself in place of the scheduled one. It needs notifications to be allowed. The alert goes when the next set starts, and when the lift is finished, saved or discarded.

The system decides the exact moment it delivers a scheduled notification, and Android may deliver one late. Veloq has measured this on an emulator only, not on a phone, so treat the alert as a prompt rather than as a stopwatch.

## Plates

You list what you own under **{{label recording.settings}}**, **{{label strength.equipment.group}}**, **{{label strength.equipment.title}}**: your **{{label strength.equipment.bars}}**, your **{{label strength.equipment.plates}}** and your **{{label strength.equipment.fixed}}**. The focus view then draws the plates for each side of the bar.

### Steps

A tap on a weight moves it by one step: 2 kg for dumbbells and kettlebells, 2.5 kg for everything else, or 5 lb if you use pounds. A rep steps by 1, and a hold by 5 seconds. <!-- figure: the step sizes of step_sizes in strength/weight.rs, a match arm no fact reader takes -->

### How a weight is made

Veloq chooses, in this order:

{{diagram plates-are-chosen}}

1. **A fixed piece.** If you own a dumbbell or kettlebell that is the weight, it is used with no plates. A two-handed dumbbell lift needs two of them, and a one-sided or kettlebell lift one.
2. **A bar of the lift's own kind.** A barbell lift takes your barbell first, the lightest first, and your EZ bar only when no barbell can make the weight. A lift named for the EZ bar does the reverse. A dumbbell lift takes a dumbbell handle. The focus view names the bar and its weight.
3. **The fewest plates.** Of the ways to make the same weight on a bar, it takes the one with the fewest plates, and among those the one with the heavier plates nearest the bar.

Plates are counted for every side loaded at once. Two dumbbells have two handles and four sides, so a plate you own four of is one on each side, and a pair of plates is one per side of a single bar.

A weight is compared in whole micrograms, with a tolerance of {{fact recording.plateToleranceGrams}} g. That is wide enough that a weight typed in pounds and converted lands on the plates that make it, and narrow enough that no real plate is mistaken for another.

### A weight that cannot be made

If the setup cannot make the weight, Veloq does not round it. The focus view says so and names the nearest weight below and the nearest above that your plates can make, or the one that exists if there is only one side.

Under **{{label strength.equipment.title}}** you can also **{{label strength.equipment.share}}** your setup, **{{label strength.equipment.import}}** one, and **{{label strength.equipment.clear}}**. An import replaces the setup you have.
