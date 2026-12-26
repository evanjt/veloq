---
title: 区间用时
description: 活动的心率区间和功率区间从哪里来，以及每个区间的用时是怎么统计的。
sidebar:
  order: 5
translatedFrom: 8c5f373e8a983acb88b7809c7c80c56c7509e34a
claims:
  - says: The heart-rate bands of an activity are the first of the activity's own zones, the sport's zones in your sport settings, and a default fraction of max HR.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/screens/zones.rs#hr_zone_bounds
  - says: The default zones top out at 0.6, 0.7, 0.8, 0.9 and 1.0 of max HR.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/screens/zones.rs#DEFAULT_HR_ZONE_UPPER_FRACTIONS
  - says: A bound belongs to the zone it closes, and a reading above the top bound is in the top zone.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/screens/zones.rs#hr_zone_index
  - says: Max HR is taken from the activity's own zones, then a file's or a connector's figure, then the sport settings, then the default.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/screens/zones.rs#max_hr_for
  - says: The time in each heart-rate zone is the activity's own recorded times when they add up to something, and otherwise the heart-rate stream sorted into the bands.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/screens/zones.rs#activity_hr_zones
  - says: Power zones are percentages of the activity's FTP, and the zone after the last edge is open at the top; an activity with no FTP has no power bands.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/screens/zones.rs#activity_power_zones
  - says: The shares shown are whole numbers that add up to the total.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/screens/zones.rs#activity_hr_zones
  - says: The card names where max HR came from for the activity's own zones and for the sport settings, and for the default shows a note that links to the thresholds.
    proof: src/features/activity/components/HRZonesChart.tsx#HRZonesChart
---

活动的图表标签页里有 **{{label activity.timeInHRZones}}** 和 **{{label activity.timeInPowerZones}}**：每个区间覆盖的范围，以及在其中度过的时间和占比。这一页说明这些范围和用时从哪里来。

{{walk activity-zones}}

## 心率区间

每个区间是一段每分钟心跳数的范围，用它的上边界来表示。边界取下面这些里第一个有值的：

1. 活动自己的区间，按活动保存时的样子；
2. 你运动设置里这项运动的区间；
3. 默认值：区间的上边界是最大心率的 0.6、0.7、0.8、0.9 和 1.0。

边界属于它所封闭的那个区间，所以正好落在边界上的读数属于较低的区间。高于最高边界的读数属于最高的区间。不是正数的读数不属于任何区间。

### 用哪个最大心率

默认区间需要一个最大心率，卡片会说明用的是哪一个。Veloq 取它有的第一个，顺序如下：

1. 活动自己区间的最高边界；
2. 来自文件或连接器的数字；
3. 你运动设置里这项运动的最大心率；
4. 备用值 {{fact zones.defaultMaxHr}} bpm。

对第一种和第三种，页头会写 **{{label activity.zoneMaxFromActivity}}** 或 **{{label activity.zoneMaxFromSettings}}**。用了备用值时，卡片会说明，“{{label activity.zoneMaxDefault}}”，并链接到阈值设置，因为{{label activity.zoneMaxDefaultHint}}。

### 每个区间的用时

如果活动自带每个区间的用时，而且这些用时加起来不为零，卡片显示的就是它们。否则，Veloq 会把心率数据流分到各个区间里，每个读数按它持续的时间计算。占比是整数，加起来等于总数。

## 功率区间

功率区间是活动 FTP 的百分比。区间的上边界保存为它的百分比，最后一个边界之后的区间没有上限。用时是活动自己的，每个区间一个。没有 FTP 的活动没有功率区间，因为没有东西可以取百分比。
