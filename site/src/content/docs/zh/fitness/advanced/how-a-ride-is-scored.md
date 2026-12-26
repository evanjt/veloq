---
title: 区间用时是怎么统计的
description: 对于 intervals.icu 没有的活动，Veloq 如何在手机上统计每个区间的用时，以及为什么不计算负荷。
sidebar:
  order: 1
translatedFrom: e37dbaecff8f57929cb6c6ae3d6ae54911b5193b
claims:
  - says: Veloq works out no load, intensity, normalised power, efficiency or decoupling for an activity, and clears any an earlier version worked out.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/fitness/fitness_series.rs#clear_worked_out_figures
  - says: An activity intervals.icu serves keeps the zone times intervals.icu gave, and Veloq counts none for it.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/fitness/ride_metrics.rs#settle_zone_times
  - says: A reading is held across the gap to the next one up to a limit, and a longer gap counts as one second.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/fitness/ride_metrics.rs#held_seconds
  - says: Time in zones is counted per second, with up to seven power zones, against the zones the athlete or the sport settings gave, and power zones only with an FTP.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/fitness/ride_metrics.rs#zone_times
  - says: Normalised power for a range picked on an activity is the fourth root of the mean fourth power of a rolling mean, and a range shorter than the window has none.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/fitness/ride_metrics.rs#range_normalised_power
  - says: Older activities are counted in pages, newest first.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/fitness/ride_metrics.rs#run_pass
---

intervals.icu 有某次活动时，它的负荷、强度和区间用时都是 intervals.icu 的，Veloq 原样显示。对其他所有活动（你导入的文件、手机录制的活动、来自 Garmin 密钥的活动），Veloq 不计算负荷、强度、标准化功率、效率或解耦，宁可不显示数字，也不显示一个零。它只自己统计一件事：在每个区间里待了多久。这一页讲具体的算法。

## 秒数

记录设备可能每秒记一次读数，也可能隔几秒记一次。Veloq 把每个读数摊到它与下一个读数之间的那些秒上，所以几秒记一次的设备也会把每一秒都算进去。超过 {{fact rideScore.holdSeconds}} 秒的间隔视为记录设备停了，这一段都不算移动。

## 区间用时

每一秒的功率归入一个区间，最多 {{fact rideScore.zoneSlots}} 个，每一秒的心率归入一个心率区间。边界先取你自己设置的，再取 intervals.icu 的运动设置。功率区间是按 FTP 划分的，所以只有当那一天适用某个 FTP 时，活动才会统计功率区间。既没有区间、也没有任何来源给出 FTP 的活动，没有区间用时：Veloq 不会退回到自己的区间。

区间和阈值从哪里来，见[阈值与区间](../thresholds-and-zones/)。

## 所选范围的标准化功率

在活动图表上选一个范围时，Veloq 会给出这个范围的标准化功率。做法是：取功率在 {{fact rideScore.rollingSeconds}} 秒内的滚动平均，把每个平均值取四次方，再求这些值的平均，最后开四次方根。比窗口还短的范围没有这个数字。它只是你所选范围的一个数字，不会计入任何负荷。

## 追赶庞大的资料库

Veloq 一次统计 {{fact rideScore.pageSize}} 个较早的活动，从最新的开始，这样资料库很大时，手机在追赶的过程中也能保持流畅。
