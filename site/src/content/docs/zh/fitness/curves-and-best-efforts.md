---
title: 曲线与最佳成绩
description: 表现页面上的功率曲线和配速曲线，以及列出你各项纪录的最佳成绩页面。
sidebar:
  order: 6
translatedFrom: c9e55712c7fe8282b2dc43e43b6a3d018476c10e
claims:
  - says: The power curve is best power for each duration, and the pace curve is best time for each distance.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/fitness/curves_local.rs#POWER_DURATIONS
  - says: The FTP line on the power curve is the cycling FTP the Thresholds page shows, from intervals.icu's sport settings or a file, never an estimate.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/fitness/sport_settings.rs#cycling_ftp
  - says: The chart tells you when its curve was worked out on the phone.
    proof: src/features/stats/components/PowerCurveChart.tsx
  - says: The pace chart shows D' and R² beside the model intervals.icu serves.
    proof: src/features/stats/components/PaceCurveChart.tsx
  - says: The best efforts screen lists cycling, running and swimming records at set checkpoints.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/screens/bests.rs#POWER_CHECKPOINTS_S
  - says: A best that is new since you last looked is marked.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/fitness/bests_seen.rs
  - says: A new best shines on its row, and a line under the period chips names the sports with something new.
    proof: src/features/fitness/screens/BestEffortsScreen.tsx
  - says: An activity's page lists the one year and all time bests it holds or held, and a best it gave up says when and why.
    proof: src/features/activity/lib/activityBests.ts
---

{{label fitnessScreen.places.performance}} 页面回答的是“我最好能做到什么？”，而且是所有时长的发挥一次性回答。

{{walk tab-fitness}}

## 曲线

选一项运动和一个范围。**{{label stats.powerCurve}}**（骑行）会沿着底部画出每个时长下你的最佳功率，从几秒到两小时左右。短的发挥在左边，长的在右边，所以一位出色的短跑型选手和一位出色的计时赛选手，线条的形状不一样。如果 Veloq 知道你的体重，可以切换到每公斤瓦数。

跑步也有一条 **{{label stats.paceCurve}}**，做法相同，只是用距离代替时长，游泳也有自己的曲线。点一个点，就会打开创下它的那次活动。

曲线上有两样东西：

- 一条虚线的 **FTP 线**，标着“FTP setting”。它读的是你 intervals.icu 运动设置里的 FTP。
- 一个**模型**，带临界功率（CP）和 W'（跑步是 D'）。这些是 intervals.icu 的模型，只有 intervals.icu 提供曲线的地方才会显示。Veloq 自己不拟合任何模型，所以在你手机上算出来的曲线只显示你的最佳成绩，没有模型。

当曲线是在你手机上根据你自己的活动算出来的时候，图表会明确告诉你。

**估算 FTP**（eFTP）是 intervals.icu 提供的数字，没有的话就留空。

对跑步来说，**坡度调整配速**开关会换成 intervals.icu 的曲线。Veloq 自己不算，所以没有 intervals.icu 就没有东西可显示。

## 最佳成绩

点体能标签页顶部的奖杯，打开 **{{label bestEffortsScreen.title}}**。

{{walk fitness-best-efforts}}

选一个时段（从一周到全部时间），每项运动会有一张卡片：

- **骑行：**从 5 秒到 2 小时。 <!-- figure: the checkpoints of the best efforts screen, a list not a constant -->
- **跑步：**从 400 米到马拉松，包括一英里和半程马拉松。 <!-- figure: the checkpoints of the best efforts screen, a list not a constant -->
- **游泳：**从 100 米到 1500 米。 <!-- figure: the checkpoints of the best efforts screen, a list not a constant -->

骑行以瓦数为先，跑步和游泳以时间为先。点一行，会打开创下它的那次活动。你的资料库里从来没有过的运动不会有卡片：只跑步的人只会看到跑步，有一次骑行活动带了功率之后才会出现骑行。如果一项都没有，则只显示一行说明。

自上次查看以来新出现的最佳成绩会有标记：奖杯会发光，时段标签会突出显示，那一行的数值会闪着金色，日期会换成纪录的颜色。读屏软件会在那一行读出“{{label common.newBest}}”。标签下面有一行写着“{{label bestEffortsScreen.newSince_other}}”，后面是有新成绩的运动，或者写着“{{label bestEffortsScreen.nothingNew}}”。只有当另一次活动现在保持着这个成绩、那次活动开始于你上次查看前一周之内或更晚、并且它的数值超过了你之前看到的，才算新的最佳成绩。之后才传到手机上的更早历史不会被标记，成绩滑出时间窗口、数值被重新算得更高，或者窗口变空，都不会降低你已经看到的数值。

实验性的 **{{label bestEffortsScreen.climbingBests}}** 卡片可以在实验性功能里打开。见[实验性功能](../../data/advanced/experimental-features/)。

## 在活动页面上

持有一年或全部时间最佳成绩的活动，或者曾经持有过的活动，会在它的第一页 **{{label activityDetail.bestHeld.title}}** 下列出。每一行给出检查点和数值，再说明这项活动是否仍然持有它。已经让出的最佳成绩会写明是哪一天、为什么：被超过、活动被移除、数据来源变了，或者这个最佳成绩超出了一年的窗口。被超过的最佳成绩会写出夺走它的活动，并可以打开。Veloq 第一次看到时就已经被持有的最佳成绩，不声称有开始的日期。

## 细节

拟合、时间窗口和每日 eFTP，见[功率和配速曲线](../advanced/power-and-pace-curves/)。
