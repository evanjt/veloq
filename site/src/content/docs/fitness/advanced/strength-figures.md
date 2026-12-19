---
title: Strength figures
description: How weighted sets, the body diagram, balance, progression and estimated one-rep max are worked out.
sidebar:
  order: 6
claims:
  - says: Sets come from the file of a strength activity, or from a session recorded in Veloq, and only active sets count.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/strength/mod.rs
  - says: There are fifteen muscle groups.
    proof: modules/veloqrs/rust/veloqrs/src/strength/muscles.rs#MUSCLES
  - says: A set counts one for each primary muscle and half for each secondary muscle.
    proof: modules/veloqrs/rust/veloqrs/src/strength/aggregate.rs
  - says: A set's volume is its weight times its repetitions, and a set with no repetitions has none.
    proof: modules/veloqrs/rust/veloqrs/src/strength/volume.rs#set_volume_kg
  - says: The diagram has five shades, and each shade's ceiling is a round step.
    proof: modules/veloqrs/rust/veloqrs/src/strength/aggregate.rs#diagram_shade_ceilings
  - says: Progression sets the average of the last two weeks against the average of the first two, and moves at a share of change.
    proof: modules/veloqrs/rust/veloqrs/src/strength/aggregate.rs#progressions_for
  - says: Balance compares quadriceps with hamstrings, chest with upper back, and biceps with triceps, larger side over smaller.
    proof: modules/veloqrs/rust/veloqrs/src/strength/aggregate.rs#BALANCE_PAIRS
  - says: A pair with too few weighted sets in total is not judged, and the total of both sides is what counts.
    proof: modules/veloqrs/rust/veloqrs/src/strength/aggregate.rs#MIN_BALANCE_SIGNAL
  - says: A balance is called out at one ratio and imbalanced at a larger one.
    proof: modules/veloqrs/rust/veloqrs/src/strength/aggregate.rs#WATCH_RATIO
  - says: Estimated one-rep max is weight times one plus repetitions over thirty, for sets of one to ten repetitions only.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/screens/strength.rs#estimated_one_rep_max
  - says: A strength session adds to fatigue and not to fitness.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/fitness/fitness_series.rs#daily_loads
  - says: A set can be reassigned to another exercise, and reverted.
    proof: src/features/strength/hooks/useCorrectExercise.ts
---

The Strength tab on Insights counts sets. This page says what a set is worth, and how each figure on the tab is built from them.

Strength is a tab on Insights, **{{label insights.strength}}**. It appears once your library holds strength sets, or knows of strength activities whose files are still to come.

{{walk insights-strength}}

## Where sets come from

A strength activity's file lists its sets. A session you recorded in Veloq lists them too. Only active sets count: rests, warm-ups and cool-downs do not.

## Weighted sets

A set is credited to every muscle its exercise works. A muscle the exercise works first counts one, and one it works second counts half. That sum is the muscle's **weighted sets**, and it is the unit most of the tab speaks in.

A set's **volume** is its weight times its repetitions. A set with no repetitions, such as a hold or a carry, has no volume.

## The body diagram

The diagram shades {{fact strength.diagramShades}} levels over the 15 muscle groups, front and back. The top of each shade is a round figure (1, 2, 2.5 or 5 times a power of ten), chosen so the busiest muscle falls in the top shade. Tap a muscle, or hold and drag across the diagram, to read it.

Which muscles an exercise works is Veloq's own table, by exercise category.

## Balance

**{{label insights.strengthBalance.volumeSplit}}** compares weighted sets across three pairs of opposing muscles: quadriceps and hamstrings, chest and upper back, biceps and triceps. For each pair the larger side is divided by the smaller:

| Ratio                                                                | Reads as                                    |
| -------------------------------------------------------------------- | ------------------------------------------- |
| Below {{fact strength.watchRatio}}                                   | Balanced                                    |
| {{fact strength.watchRatio}} up to {{fact strength.imbalancedRatio}} | Worth watching                              |
| {{fact strength.imbalancedRatio}} or more                            | Imbalanced                                  |
| One side has none                                                    | {{label insights.strengthBalance.oneSided}} |

A pair with fewer than {{fact strength.minBalanceSets}} weighted sets across both sides together is left out, whatever its ratio: two sets against one is the same ratio as twenty against ten, and says far less. No side is called the better one.

## Progression

Progression compares the average weighted sets of the last two weeks with the first two weeks of the weeks it looks at. A change of {{fact insights.volumeChangePercent}} per cent or more is called up or down, and anything smaller flat. A muscle with nothing in the first two weeks and something since reads as up.

## Estimated one-rep max

For a set of one to ten repetitions, the estimate is weight × (1 + repetitions ÷ 30). A set outside that range gives none. Tap an exercise to see its best set, its best volume, its estimated one-rep max over time and every session.

## Correcting an exercise

A watch may name a set wrongly. On an activity's exercises you can select sets, pick the exercise they were, and **{{label strength.revertCorrection}}** puts them back. The tab then counts the corrected sets.
