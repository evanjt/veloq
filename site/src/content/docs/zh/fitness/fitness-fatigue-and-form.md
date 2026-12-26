---
title: 读懂体能、疲劳和状态
description: 体能图表上三条线的含义，如何读状态区间，以及日历和周卡片多给了什么。
sidebar:
  order: 4
translatedFrom: 9947ec04f6eb243dad02803acbd0443e3a782851
claims:
  - says: Fitness, fatigue and form are the days intervals.icu served, and Veloq adds nothing to them.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/wellness.rs#wellness_days
  - says: A library without intervals.icu holds no fitness, fatigue or form, and an earlier version's are cleared.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/fitness/fitness_series.rs#clear_worked_out_figures
  - says: The days default to 42 for fitness and 7 for fatigue.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/screens/zones.rs#DEFAULT_FITNESS_DAYS
  - says: Form is rounded fitness minus rounded fatigue, and the same four edges place absolute and percentage form in a zone.
    proof: modules/veloqrs/rust/veloqrs/src/form.rs#FORM_ZONE_BOUNDS
  - says: The Form setting follows the intervals.icu profile on Auto, and reads absolute when the library has no profile.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/wellness.rs#reads_form_as_percent
  - says: A day picked on the grid under the period opens its activity, or a picker when it holds several.
    proof: src/app/sheets/day-activities.tsx
---

{{label fitnessScreen.fitnessAndFatigue}} 图表是 {{label fitnessScreen.places.fitness}} 页面上的第一样东西，也是大多数人打开 Veloq 的原因。

{{walk tab-fitness}}

## 三个数字

- **体能**是你的训练负荷在较长一段时间内的平均值，除非 intervals.icu 另有设置，否则是 {{fact fitness.defaultDays.fitness}} 天。它涨得慢，也掉得慢。它是你积累下来的东西。
- **疲劳**是同样的负荷在较短一段时间内的平均值，是 {{fact fitness.defaultDays.fatigue}} 天。大强度的一周之后它会猛涨，休息之后会回落。它是你身上背着的东西。
- **状态**是体能减去疲劳。为正，意味着你背的比你积累的少。为负，意味着你在消耗已有的积累。

这三个数字都是 intervals.icu 的，由它根据手上的负荷算出。Veloq 原样显示，什么都不加，所以 intervals.icu 没有的活动不会让其中任何一个变化。没有 intervals.icu 的资料库就没有体能图表。

## 区间

线条下面的状态图表按区间着色：

- **{{label formZones.highRisk}}**，很负：疲劳很多，而背后的体能不够。
- **{{label formZones.optimal}}**：通常进行大强度训练的范围。
- **{{label formZones.greyZone}}**，在零附近：既不累也不新鲜。
- **{{label formZones.fresh}}**：休息得很好，可以去比赛了。
- **{{label formZones.transition}}**：休息过头了，你多半已经掉了体能。

确切的边界和计算方法见[体能、疲劳和状态](../advanced/fitness-fatigue-and-form/)。它们是参考，不是规则。很多人在某个区间的边缘感觉很好，却在区间中间感觉很糟。

{{label settings.display}}设置里的 **{{label settings.formDisplay}}** 决定状态显示为数字还是体能的百分比。**{{label settings.formDisplayAuto}}** 跟随你的 intervals.icu 个人资料，没有资料时显示为数字。

## 读某一天

沿着图表拖动，可以读任何一天。时段下面那个小格子是你最近一年，一天一格，着色的格子是你选的时段。按住或在上面拖动，那天的日期、活动和运动时间就会取代时段的位置。点这一行，那天就会打开。如果那天做了不止一件事，你来选看哪个。叉号可以把时段换回来。

**{{label fitnessScreen.rampRate}}** 是过去一周里你的体能变化了多少，来自 intervals.icu。涨得太陡是人们受伤的原因，所以在连续几周的高强度之后要留意它。

点 **{{label fitnessScreen.understandingMetrics}}**，可以看到采用的天数和数字的来源。为什么这很重要，见[这是谁的数字](../whose-number-it-is/)。

## 日历页面

**{{label fitnessScreen.places.calendar}}** 用另一种方式呈现同样的几周：

- **周卡片**把这一周、这个月或更长的时段，与它之前同样长的时段做对比：活动、时间、距离和负荷。除非两段时间都完整地在你的手机上，否则不显示箭头。
- **活动日历**是最长一年的日子，按总运动时间着色。触摸并拖动，可以读某一天的体能、疲劳、状态、睡眠和体重。
- **年度对比**按月把今年和去年放在一起。

如果有提示说部分范围还没有下载，点一下，历史记录面板可以让你把其余的取回来。
