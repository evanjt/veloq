---
title: 体能、疲劳和状态
description: 体能、疲劳、状态和增幅率从哪里来，一次活动给它们加了多少，以及状态怎么读。
sidebar:
  order: 2
translatedFrom: cf86dde65d743c6aac9dc800eebb7487518f8198
claims:
  - says: Fitness, fatigue and form are the days intervals.icu served, and Veloq adds nothing to them.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/wellness.rs#wellness_days
  - says: A library without intervals.icu holds no fitness, fatigue or form, and an earlier version's are cleared.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/fitness/fitness_series.rs#clear_worked_out_figures
  - says: What one activity adds to fitness and fatigue is its load times one minus the exponential of minus one over the days, and a strength session adds nothing to fitness.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/screens/zones.rs#activity_load_impact
  - says: The days default to 42 for fitness and 7 for fatigue.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/screens/zones.rs#DEFAULT_FITNESS_DAYS
  - says: Form is rounded fitness minus rounded fatigue, or that as a share of rounded fitness, and has no figure when fitness rounds to nothing.
    proof: modules/veloqrs/rust/veloqrs/src/form.rs#form_in_unit
  - says: The same four edges place absolute form and percentage form in a zone.
    proof: modules/veloqrs/rust/veloqrs/src/form.rs#FORM_ZONE_BOUNDS
  - says: The Form setting follows the intervals.icu profile on Auto, and reads absolute when the library has no profile.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/wellness.rs#reads_form_as_percent
---

体能、疲劳和状态是 intervals.icu 的数字。它根据手上每一天的负荷算出来，Veloq 把每一天按 intervals.icu 给的样子显示出来。Veloq 不在手机上算其中任何一个，所以 intervals.icu 没有的活动不会增加任何东西，没有 intervals.icu 的资料库也完全没有体能、疲劳和状态。

## 两条移动平均

体能和疲劳都是每日负荷的平均值，近几天的权重比久远的几天更大。每一天，平均值都会朝当天的负荷移动差距的一定比例：

```
average = average + (load − average) × weight
weight  = 1 − e^(−1 ÷ days)
```

体能用的天数长，所以变化慢。疲劳用的天数短，所以变化快。天数取自 intervals.icu 为每个日期保存的值，{{label thresholds.title}} 会显示它们。没有的话就用默认值：体能 {{fact fitness.defaultDays.fitness}} 天，疲劳 {{fact fitness.defaultDays.fatigue}} 天。天数不能在 Veloq 里设置。

活动页面会显示这一次活动加了多少：它的负荷乘以上面的权重，分别算体能和疲劳，记在它的日期上。力量训练会增加疲劳，不增加体能。intervals.icu 没有给出负荷的活动不显示占比。

**增幅率**是过去一周体能的变化量，按 intervals.icu 给出的当天数值显示。

{{walk fitness-chart}}

## 状态

状态是体能减去疲劳，两者各自先取整，所以一天的三个数字加起来总是对得上。用百分比表示时，就是这个差值占取整后体能的比例。体能取整后为零的那一天没有百分比。

| 状态                                                           | 区间                           |
| -------------------------------------------------------------- | ------------------------------ |
| 低于 {{fact form.edges.highRisk}}                              | {{label formZones.highRisk}}   |
| {{fact form.edges.highRisk}} 到 {{fact form.edges.optimal}}    | {{label formZones.optimal}}    |
| {{fact form.edges.optimal}} 到 {{fact form.edges.greyZone}}    | {{label formZones.greyZone}}   |
| {{fact form.edges.greyZone}} 到 {{fact form.edges.fresh}}      | {{label formZones.fresh}}      |
| {{fact form.edges.fresh}} 及以上                               | {{label formZones.transition}} |

不管状态显示为数字还是百分比，用的都是同样的边界。在{{label settings.display}}设置里，**{{label settings.formDisplay}}** 这个选项决定显示哪一种：**{{label settings.formDisplayAuto}}** 跟随你的 intervals.icu 个人资料，没有资料时显示为数字。

## 谁的负荷

每一天背后的负荷都是 intervals.icu 的。它没有的活动（文件、Garmin 活动、手机录制的活动）没有负荷，有没有它，图表都是一样的。[以谁的数字为准](../../whose-number-it-is/)说明了没有 intervals.icu 的资料库还能显示什么。

两个来源报告了同一天时，[哪个数字优先](../../../sources/advanced/which-figure-wins/)说明这一天显示哪一个。
