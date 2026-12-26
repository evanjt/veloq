---
title: 这是谁的数字
description: 什么时候是 intervals.icu 的数字，什么时候是 Veloq 在你手机上算出来的，以及没有 intervals.icu 会缺什么。
sidebar:
  order: 3
translatedFrom: 4a477b00ba9f695121a535293cfe95cf668e8061
claims:
  - says: Veloq works out no load, intensity, normalised power, efficiency or decoupling for an activity, and clears any an earlier version worked out.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/fitness/fitness_series.rs#clear_worked_out_figures
  - says: Veloq counts an activity's time in zones only against the zones and threshold a source gave.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/fitness/ride_metrics.rs#settle_zone_times
  - says: A library with no intervals.icu has its curves worked out by Veloq on the phone.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/fitness/curves_local.rs
  - says: Fitness, fatigue and form are the days intervals.icu served, and Veloq adds nothing to them.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/wellness.rs#wellness_days
---

训练数字的好坏取决于它的来源，所以 Veloq 只守一条规则，而它解释了你在 {{label navigation.fitness}} 标签页上看到的大部分内容。

## 规则

负荷、强度、体能、疲劳和状态来自 intervals.icu，否则就留空。Veloq 不在手机上计算它们。intervals.icu 没有的活动没有负荷，Veloq 不会为它显示一个零，而是什么都不显示。

{{walk tab-fitness}}

| 你的资料库 | 负荷和强度 | 体能、疲劳和状态 | 区间时间 | 曲线 |
| --- | --- | --- | --- | --- |
| 只有 intervals.icu | intervals.icu 的 | intervals.icu 的 | intervals.icu 的 | intervals.icu 的 |
| intervals.icu 加其他来源 | intervals.icu 有这个活动就用它的，其余没有 | intervals.icu 的 | intervals.icu 有这个活动就用它的，其余用 Veloq 的 | intervals.icu 的，并叠加其他活动的最佳成绩 |
| 没有 intervals.icu | 没有 | 没有 | Veloq 的，按你或某个来源设定的区间 | Veloq 的，在手机上算 |

如果 intervals.icu 有某个活动，它对这个活动的数字永远优先。Veloq 从不推翻它。

只有在某个来源给出了区间（功率还要有 FTP）时，Veloq 才会自己统计每个区间里的时间。什么都没有的话，活动就不显示区间时间。

## 没有 intervals.icu 就拿不到的

Veloq 不会算 intervals.icu 算的所有东西。你的资料库里没有 intervals.icu 时，下面这些都缺，应用会留空，而不是瞎猜：

- 一次活动的负荷、强度、标准化功率、效率和解耦
- 体能、疲劳、状态和增幅率
- 坡度调整配速曲线，以及跑步中的坡度调整通道
- W' 平衡、TRIMP、strain、心率恢复和天气
- 所有功率模型，包括临界功率和 W′
- 来自 Apple 健康或 Health Connect 的睡眠评分，因为两者都不提供
- 肌肉酸痛、疲劳、压力、情绪和动力

这些都不妨碍你使用这个标签页。总量、日历、曲线、最佳成绩和健康数据仍然都在。

## 想看技术细节

计算过程和来源的优先顺序，见[区间时间是怎么统计的](../advanced/how-a-ride-is-scored/)和[哪个数字优先](../../sources/advanced/which-figure-wins/)。
