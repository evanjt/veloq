---
title: 分析页面
description: 训练量、曲线、区间、周期和探索在电脑上算的是什么，以及每个数字背后的限制和规则。
sidebar:
  order: 1
translatedFrom: 5bfd95b778851f01aa1c52a9bc0b9dd51dd30d2c
claims:
  - says: The Analysis group lists Fitness, Volume, Curves, Zones, Periods, Explore and Insights.
    proof: web/connect/pages.ts#NAV
  - says: Volume groups by week, month or year, measures time, distance, climb, load or the count of activities, and draws totals or a running total through the year.
    proof: web/connect/volume.ts#MEASURES
  - says: A power curve is read for cycling, a pace curve for running and swimming, and a heart rate curve for cycling and running.
    proof: web/connect/curves.ts#KIND_SPORTS
  - says: Grade-adjusted pace is offered for a running pace curve.
    proof: web/connect/curves.ts
  - says: Power zones are set for cycling only, and the other sports are read by heart rate.
    proof: web/connect/zones.ts#hasPowerZones
  - says: Zones groups time by week or month and shows it as time or as a share.
    proof: web/connect/zones.ts#zonesChoices
  - says: Explore draws any of thirteen figures against another, or a figure against the date.
    proof: web/connect/explore.ts#FIGURES
  - says: Explore fits an ordinary least squares line, and its spread is the square root of the squared residuals over the points less two, and zero for two points.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/fitness/activity_columns.rs#fit_line
  - says: No line is drawn for fewer than two points or for points that all share one horizontal value.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/fitness/activity_columns.rs#fit_line
  - says: Normalised power, efficiency factor and decoupling are intervals.icu's, and are blank for an activity it does not hold.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/fitness/ride_metrics.rs
  - says: A change on Periods is marked only when it passes a deadband set for each figure, and fatigue, form, climb and load carry no good or bad.
    proof: modules/veloqrs/rust/veloqrs/src/stats/trend_table.rs#TREND_METRICS
  - says: The percentage change is the move over the earlier total, rounded, and absent when the earlier total is not above zero.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/screens/trends.rs#stat_trend
  - says: No change is judged while either period is not fully on the phone.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/screens/trends.rs#summary_comparison
---

分析页面在侧边栏的 **{{label connectPage.nav.analysis}}** 分组里。它们读取的是和手机相同的资料库，并加上宽屏适合的选择：任意时间段、同时选多种运动，而且每个选择都保存在页面地址里，所以书签或复制的链接会重新打开同一张图表。

{{walk connect-fitness}}

## 训练量

**{{label connectPage.volume.bucketLabel}}** 可以是周、月或年。**{{label connectPage.volume.measureLabel}}** 可以是时间、距离、爬升、负荷或活动数量。**{{label connectPage.volume.viewLabel}}** 可以是每个时段的合计，也可以是 **{{label connectPage.volume.view.cumulative}}**，一路累计整年。没有记录负荷的活动会单独计数，所以负荷合计不会把它们当作零来读。

## 曲线

曲线是你在每个时长上取得过的最好成绩，一次看一种运动：骑行看功率，跑步和游泳看配速，骑行和跑步看心率。跑步配速曲线可以显示为 **{{label connectPage.curves.gap}}**。

一张图表最多放 {{fact link.curveWindows}} 个窗口，每个窗口是一个时间段，所以今年可以叠在去年的 {{label connectPage.curves.lastYearSameDates}} 上面。没有任何成绩的窗口会直说没有，而不是画一条平线。

## 区间

**{{label connectPage.zones.kind}}** 是功率或心率。功率区间只为骑行设定，其他每种运动都按心率来读。每个区间里的时间按周或月分组，以时间或占比显示。这些区间就是设置里的那些，所以改了阈值，这个页面统计的内容也会跟着变。阈值从哪里来，见[阈值和区间](../../../fitness/advanced/thresholds-and-zones/)。

## 周期

并排的两个周期，**{{label connectPage.periods.a}}** 和 **{{label connectPage.periods.b}}**，每个数据显示各自的合计和两者之间的变化。**{{label connectPage.periods.swap}}** 会把它们对调。

时间在区间里的分布和曲线两个面板读取一种运动，在它们上方选择，并保存在地址里。页面一开始会选两个周期里时间最多的那种运动。骑行按功率读，跑步和游泳在区间里按心率读，在曲线里按配速读。

只有变化超过属于该数据的死区时才会画出标记：体能和疲劳必须变化超过一点，状态必须变化超过两点，因为状态是这两者的差。百分比是变化量除以较早的合计，四舍五入到整数，较早的合计为零时就不显示。

疲劳、状态、爬升和负荷不分好坏，因为数值更高既不是好事也不是坏事。体能，以及一周的小时数、活动数和距离，则分好坏。

当任何一个周期没有完整地在手机上时，页面会说 **{{label connectPage.periods.partial}}** 手机上现有内容的合计并不是这个周期的合计，拿它做对比，得到的是一个你从未发生过的变化。

## 探索

**{{label connectPage.explore.xAxis}}** 和 **{{label connectPage.explore.yAxis}}** 各取十三个数据中的一个，横轴也可以改成 **{{label connectPage.explore.figure.date}}**，画出一个数据随时间的变化。读取的内容包含该周期最新的 {{fact link.exploreMostActivities}} 个活动，所以在大型资料库里选很宽的周期，画出来的是较近的那些。

这条线是普通最小二乘拟合，`y = a + bx`。旁边的离散度表示各点离这条线有多远：各点与线之差的平方和，除以点数减二，再取平方根。穿过一对点的直线能完全拟合它们，所以它们的离散度是零。只有一个点，或者所有点的横向数值相同时，就不画线。

其中三个数据来自 intervals.icu，Veloq 一个都不自己计算：**{{label connectPage.explore.figure.normalisedPower}}**、**{{label connectPage.explore.figure.efficiencyFactor}}** 和 **{{label connectPage.explore.figure.decoupling}}**。intervals.icu 里没有的活动，这三个数据都是空白，而不是零。
