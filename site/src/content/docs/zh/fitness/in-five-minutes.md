---
title: 五分钟了解体能
description: 体能标签页、它的四个页面，以及一个能说明你看到的是谁的数字的核心想法。
sidebar:
  order: 2
translatedFrom: aacfcb1cb6d99daf5515c51a1d3348852b293a88
claims:
  - says: The Fitness tab has four pages, Fitness, Calendar, Performance and Trends.
    proof: src/features/fitness/screens/FitnessScreen.tsx
  - says: One range picker serves the Fitness, Performance and Trends pages, and Performance picks one sport of cycling, running and swimming from a row of icons.
    proof: src/features/fitness/components/FitnessSportRow.tsx
  - says: Trends offers an icon for every sport family the library holds, any number of them chosen, none chosen meaning every sport.
    proof: src/features/fitness/components/TrendsSportRow.tsx
  - says: Choosing cycling, running or swimming on Trends puts Performance on that sport's curve, and choosing a sport with no curve leaves Performance as it was.
    proof: src/features/fitness/screens/FitnessScreen.tsx
  - says: On the Fitness page the range picker sits over a strip of the year's days, and pressing or dragging on it selects a day that the fitness and wellness charts read until it is cleared.
    proof: src/features/stats/components/PeriodDayBar.tsx
  - says: Trends opens on a Volume card, a bar a day for a week or a month and a bar a week beyond, stacked by sport, whose average leaves out the bar still running.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/fitness/derivations/pooled/totals.rs#volume_spans
  - says: Hours, distance or load is one choice for the Trends page, shared by the Volume card and the year comparison.
    proof: src/features/fitness/screens/FitnessScreen.tsx
  - says: The cards on a page can be hidden or reordered from the screen's edit sheet.
    proof: src/features/fitness/lib/fitnessLayout.ts
  - says: With no intervals.icu and no wellness source, the Fitness tab opens on Calendar.
    proof: src/shared/app/fitnessEntry.ts
  - says: Load, fitness, fatigue and form are intervals.icu's, and a library without intervals.icu has none.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/fitness/fitness_series.rs#clear_worked_out_figures
  - says: The Calendar page holds the Week plan card, eight rows a week, Monday to Sunday then Any day, with arrows to step the week and an Open plan row that opens the Plan screen on that week.
    proof: src/features/fitness/components/sections/WeekPlanCard.tsx
  - says: The week plan is kept on the phone and in its backup, and works with no intervals.icu account.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/week_plan/plan_read.rs#build_weeks
---

**{{label navigation.fitness}}** 标签页放的是关于*你*的数字，而不是关于某一次活动的数字：你有多强，有多累，你的最佳成绩排得怎么样，你的阈值是多少。

{{walk tab-fitness}}

## 四个页面

左右滑动，或者点顶部的名称。

- **{{label fitnessScreen.places.fitness}}** 有 {{label fitnessScreen.fitnessAndFatigue}} 图表和你的健康数据趋势。怎么读它，见[读懂体能、疲劳和状态](../fitness-fatigue-and-form/)。
- **{{label fitnessScreen.places.calendar}}** 是你自己的一周计划、周卡片，以及按运动时长着色的一整年的日子。计划的内容见[计划页面](../the-plan-screen/)。
- **{{label fitnessScreen.places.performance}}** 是你的功率或配速曲线。见[曲线与最佳成绩](../curves-and-best-efforts/)。
- **{{label fitnessScreen.places.trends}}** 是你一直在做的事：所选范围内的 {{label fitnessScreen.volume}}、训练区间，以及今年和去年的对比。

没有 intervals.icu，也没有健康数据来源时，就没有体能可显示，所以这个标签页会打开 **{{label fitnessScreen.places.calendar}}**，那里有你自己的总量。

一个范围选择器（从一周到一年）同时决定体能、表现和趋势三个页面的时间跨度。在体能页面，选择器上方是一条一年中每一天的色条，每天一格，按运动时长着色，所选范围在其后着上底色。按住或在色条上拖动可以选一天：体能和健康数据图表会读取那一天，**{{label fitnessScreen.clearDay}}** 可以把它们恢复。日历页面固定显示同一个选择器和色条，所以在任一页面选中的一天，两页都会显示。它的周卡片有自己的周、月和更长的选择器。表现页面有一排三个运动图标（骑行、跑步、游泳），并写出你选中的那一项。在你选之前，Veloq 会选这三项里你最近做得最多的，你也可以在设置里设置 **{{label settings.primarySport}}**。趋势页面为你做过的每一类运动各有一个图标。想点几个都行，一个都不点就是全部一起算。在那里选骑行、跑步或游泳，表现页面会跟着换到同一条曲线。没有曲线的运动，比如健身房训练，不会改变表现页面。

**{{label fitnessScreen.volume}}** 卡片在一周或一个月内每天画一根柱，更长的范围则每周（周一到周日）一根。每根柱按运动堆叠，用该运动的颜色，所以一个骑跑连练的周会两种都显示。在上面一行里选一项运动，就只留下它的柱，刻度重新画过以适配。柱上方的两个数字是每天或每周的平均值，以及这个范围的总量。平均值只算已经结束的柱，所以仍在进行的那根画成轮廓，不计入。点按或拖过一根柱，它的日期和数值会显示在同样的两处。**{{label stats.hours}}**、**{{label activity.distance}}** 或 **{{label metrics.load}}** 是整个页面的同一个选择，年度对比也跟着它走。力量训练没有距离，所以这样的组合会得到一幅空图，并写明这一点。

## 你的周计划

**{{label fitnessScreen.places.calendar}}** 页面有 **{{label weekPlan.title}}** 卡片，在你重新排序之前，它位于周卡片下方。这是你为这一周写的计划，共八行：周一到周日，再加 **{{label weekPlan.anyDay}}**。每一行都是一行高，不论空着还是有内容，所以数据到达时卡片的高度不会变。它只放计划，别的都不放。你做了什么，在它下面的周卡片和体能页面里。往前规划、回头看，以及为你做过的活动对号入座，见[规划你的训练](../planning/)。

{{walk fitness-calendar}}

- 点有条目的一行，打开那一天。
- 点空行，为那一天添加条目。
- 用顶部的箭头切换到另一周。
- 底部的 **{{label plan.open}}** 会在卡片所显示的那一周打开[计划页面](../the-plan-screen/)，让你把计划和实际做的放在一起看。

计划保存在你的手机和它的备份里。没有 intervals.icu 账号也能用，只有文件、Garmin 或健康数据来源的 Veloq 资料库同样有它。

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
