---
title: 五分钟了解体能
description: 体能标签页、它的四个页面，以及一个能说明你看到的是谁的数字的核心想法。
sidebar:
  order: 2
translatedFrom: 3c57dc3e4abf3463f82c616ca3eff6ca147ce3ed
claims:
  - says: The Fitness tab has four pages, Fitness, Calendar, Performance and Trends.
    proof: src/features/fitness/screens/FitnessScreen.tsx
  - says: One range picker serves the Fitness, Performance and Trends pages, and the sport chips sit on Performance and Trends.
    proof: src/features/fitness/components/FitnessSportRow.tsx
  - says: On the Fitness page the range picker sits over a strip of the year's days, and pressing or dragging on it selects a day that the fitness and wellness charts read until it is cleared.
    proof: src/features/stats/components/PeriodDayBar.tsx
  - says: The cards on a page can be hidden or reordered from the screen's edit sheet.
    proof: src/features/fitness/lib/fitnessLayout.ts
  - says: Load, fitness, fatigue and form are intervals.icu's, and a library without intervals.icu has none.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/fitness/fitness_series.rs#clear_worked_out_figures
---

**{{label navigation.fitness}}** 标签页放的是关于*你*的数字，而不是关于某一次活动的数字：你有多强，有多累，你的最佳成绩排得怎么样，你的阈值是多少。

{{walk tab-fitness}}

## 四个页面

左右滑动，或者点顶部的名称。

- **{{label fitnessScreen.places.fitness}}** 有 {{label fitnessScreen.fitnessAndFatigue}} 图表和你的健康数据趋势。怎么读它，见[读懂体能、疲劳和状态](../fitness-fatigue-and-form/)。
- **{{label fitnessScreen.places.calendar}}** 有周卡片、按运动时长着色的一整年的日子，以及今年和去年的对比。
- **{{label fitnessScreen.places.performance}}** 是你的功率或配速曲线。见[曲线与最佳成绩](../curves-and-best-efforts/)。
- **{{label fitnessScreen.places.trends}}** 是训练区间、估算 FTP、阈值和有氧解耦。

一个范围选择器（从一周到一年）同时决定体能、表现和趋势三个页面的时间跨度。在体能页面，选择器上方是一条一年中每一天的色条，每天一格，按运动时长着色，所选范围在其后着上底色。按住或在色条上拖动可以选一天：体能和健康数据图表会读取那一天，**{{label fitnessScreen.clearDay}}** 可以把它们恢复。日历页面没有这个选择器，它的周卡片有自己的周、月和更长的选择器。运动筛选标签（骑行、跑步、游泳）出现在表现和趋势页面。在你选之前，Veloq 会选这三项里你最近做得最多的，你也可以在设置里设置 **{{label settings.primarySport}}**。

下拉可以请求同步。

## 核心想法：这是谁的数字

负荷、体能、疲劳和状态都是 intervals.icu 的。Veloq 按 intervals.icu 提供的原样显示，自己一个都不算：

- **只有 intervals.icu。** 每个数字都是 intervals.icu 的。
- **intervals.icu 加其他来源**（文件、Garmin、手机自己的录制）。体能、疲劳和状态是 intervals.icu 的每日数值。intervals.icu 没有的活动没有负荷，也不会给它们增加任何东西。
- **没有 intervals.icu。** 没有负荷、体能、疲劳和状态。总量、日历、曲线、最佳成绩和健康数据仍然都在。

细节，以及没有 intervals.icu 就拿不到的那一小串东西，见[这是谁的数字](../whose-number-it-is/)。

## 值得先做的两件事

1. 打开图表上的 **{{label fitnessScreen.understandingMetrics}}** 按钮。它会说明这些数字是什么，从哪里来。
2. 检查你的阈值。它们来自你的各个来源，你的区间和在每个区间里花的时间都跟着它们走。各自从哪里来，见[阈值与个人资料](../thresholds-and-profile/)。

## 细节

想了解数字背后的方法，[进阶页面](../#the-detail)给出了计算过程。
