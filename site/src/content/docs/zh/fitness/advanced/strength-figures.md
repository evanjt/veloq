---
title: 力量图表
description: 加权组数、人体图、平衡、进步和估算一次最大重复重量是怎么算出来的。
sidebar:
  order: 6
translatedFrom: 3c5fd0b9a658dd4550d9bdad8a9675abc6bcd713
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
  - says: A set can be reassigned to another exercise, and reverted.
    proof: src/features/strength/hooks/useCorrectExercise.ts
---

“洞察”里的力量标签页按组数来统计。这一页说明一组值多少，以及标签页上的每个数字是怎么用它们算出来的。

力量是“洞察”里的一个标签页，**{{label insights.strength}}**。你的资料库里有力量组数，或者知道有力量活动、文件还没到时，它就会出现。

{{walk insights-strength}}

## 组数从哪里来

力量活动的文件会列出它的各组。你在 Veloq 里录制的训练也会列出。只有有效的组才算：休息、热身和放松不算。

## 加权组数

一组会记到它的动作锻炼到的每一块肌肉上。动作主要锻炼的肌肉记一，其次锻炼的记一半。这个总和就是这块肌肉的**加权组数**，也是标签页上大部分内容使用的单位。

一组的**训练量**是它的重量乘以重复次数。没有重复次数的组，比如静力支撑或负重行走，没有训练量。

## 人体图

人体图在 15 个肌肉群上分 {{fact strength.diagramShades}} 档深浅，正面和背面都有。每一档的上限是一个整数（1、2、2.5 或 5 乘以 10 的某次幂），选法是让练得最多的肌肉落在最深的一档。点一块肌肉，或者按住在图上拖动，就能读到它的数字。

每个动作锻炼哪些肌肉，用的是 Veloq 自己的表，按动作类别划分，每个与所属类别不同的具名动作另有一条。

## 平衡

**{{label insights.strengthBalance.volumeSplit}}** 比较三对相对肌肉的加权组数：股四头肌和腿后侧肌群，胸和上背，肱二头肌和肱三头肌。每一对用较大的一边除以较小的一边：

| 比值                                                                 | 解读                                        |
| -------------------------------------------------------------------- | ------------------------------------------- |
| 低于 {{fact strength.watchRatio}}                                    | 平衡                                        |
| {{fact strength.watchRatio}} 到 {{fact strength.imbalancedRatio}}    | 值得留意                                    |
| {{fact strength.imbalancedRatio}} 或更高                             | 不平衡                                      |
| 有一边是零                                                           | {{label insights.strengthBalance.oneSided}} |

两边加起来的加权组数少于 {{fact strength.minBalanceSets}} 的一对不参与判断，不管比值是多少：二比一的比值和二十比十一样，但说明的东西少得多。不会说哪一边更好。

## 进步

进步是拿所看周数里最后两周的平均加权组数，和最前面两周比较。变化达到 {{fact insights.volumeChangePercent}} % 或更多，就算上升或下降，更小的算持平。最前面两周什么都没有、之后有了记录的肌肉，算上升。

## 估算一次最大重复重量

对重复一到十次的组，估算值是重量 × (1 + 重复次数 ÷ 30)。超出这个范围的组没有估算值。点一个动作，可以看到它的最佳一组、最佳训练量、估算一次最大重复重量随时间的变化，以及每一次训练。

## 纠正动作

手表可能把某一组的动作认错。在活动的动作列表里，你可以选中这些组，选出它们真正的动作，**{{label strength.revertCorrection}}** 可以把它们改回去。之后标签页统计的就是纠正后的组数。
