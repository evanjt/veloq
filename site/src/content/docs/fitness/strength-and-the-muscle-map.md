---
title: Strength and the muscle map
description: What the Strength tab shows, how to read the muscle map, balance and progression, and how to fix a set the watch got wrong.
sidebar:
  order: 9
claims:
  - says: Sets come from the file of a strength activity, or from a session recorded in Veloq, and only active sets count.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/strength/mod.rs
  - says: There are fifteen muscle groups.
    proof: modules/veloqrs/rust/veloqrs/src/strength/muscles.rs#MUSCLES
  - says: A set counts one for each primary muscle and half for each secondary muscle.
    proof: modules/veloqrs/rust/veloqrs/src/strength/aggregate.rs
  - says: Balance compares quadriceps with hamstrings, chest with upper back, and biceps with triceps.
    proof: modules/veloqrs/rust/veloqrs/src/strength/aggregate.rs#BALANCE_PAIRS
  - says: A pair with too few weighted sets in total is not judged.
    proof: modules/veloqrs/rust/veloqrs/src/strength/aggregate.rs#MIN_BALANCE_SIGNAL
  - says: Estimated one-rep max is for sets of one to ten repetitions only.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/screens/strength.rs#estimated_one_rep_max
  - says: A set can be reassigned to another exercise, and reverted.
    proof: src/features/strength/hooks/useCorrectExercise.ts
  - says: Equipment holds bars, plates and fixed weights, and is shared and imported as a file.
    proof: src/app/strength-equipment.tsx
---

Under **{{label insights.title}}**, the **{{label insights.strength}}** tab turns your sets into a picture of where the work is going. It shows once your library holds strength sessions.

{{walk insights-strength}}

Pick a period, from a week to six months. Sets come from the file of a strength activity (a watch, say), or from a session you recorded in Veloq. Only working sets count. Rests, warm-ups and cool-downs do not.

## The muscle map

A body, front and back, shaded by how much work each of 15 muscle groups did. The darker the shade, the more. The shades are relative to your busiest muscle in the period, so the map shows where the work went, not whether it was enough.

Tap a muscle, or hold and drag across the map, to read it and see which exercises hit it.

The muscles an exercise works are Veloq's own table by exercise type. A back squat is counted as a quad exercise, for instance. It is a guide, not a scan. The body drawn follows the sex in your profile.

## Weighted sets

A set counts in full for the main muscle it works, and half for each helper. A bench press is a chest set and half a set each for the triceps and shoulders. Reps and volume are halved the same way, so one lift never counts twice.

## Balance

**{{label insights.strengthBalance.volumeSplit}}** sets one side of a pair against the other: quadriceps against hamstrings, chest against upper back, biceps against triceps. It tells you how lopsided the volume is: close, worth watching, well off, or **{{label insights.strengthBalance.oneSided}}**. It never calls one side better. If a pair has barely any sets between the two sides, it is left off rather than judged on noise.

## Progression

Whatever period you picked, progression looks at the last four weeks. It sets the average of the most recent two weeks against the two before. A move of 15 per cent or more shows as up or down.

## One exercise

Tap an exercise for your best set, your estimated one-rep max, your best volume, the one-rep max over time, and every session. The one-rep max is an estimate from sets of one to ten reps, so a set of twenty does not feed it.

## When the watch got it wrong

Open the activity, then **{{label activityDetail.tabs.exercises}}**. Select the sets that were wrongly named, tap **{{label strength.changeExercise}}** and pick the right one. **{{label strength.revertCorrection}}** puts it back.

On a lift you recorded in Veloq with a watch running alongside, a set whose reps or weight differ from the watch's file shows the watch's figures under it. Tap them to take them. Until you do, the set keeps what you logged.

## Equipment

If you record strength sessions in Veloq, **{{label strength.equipment.title}}** (under Recording, then Strength settings) takes your bars, plates and fixed weights. While recording, Veloq then tells you what to put on each side of the bar.

## The detail

[Strength figures](../advanced/strength-figures/) has the sums, and the cards on Insights are in [The Insights tab](../insights/).
