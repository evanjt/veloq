---
title: 功率曲线与配速曲线
description: 功率曲线和配速曲线在手机上是怎么算出来的，以及哪些只有 intervals.icu 才有。
sidebar:
  order: 3
translatedFrom: bf963e7165bb89cd6fe444861945e5130ed1754d
claims:
  - says: Veloq's own curves hold the best power at 61 durations and the best time at 20 distances.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/fitness/curves_local.rs#POWER_DURATIONS
  - says: Only the first stretch of an activity, up to a longest length, is read for the curves, and a missing reading or a gap in the clock reads as nought.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/fitness/curves_local.rs#resample_1hz
  - says: The pace chart shows D' and R² beside the model intervals.icu serves.
    proof: src/features/stats/components/PaceCurveChart.tsx
  - says: The pace curve's distances run from the shortest to the marathon.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/fitness/curves_local.rs#PACE_DISTANCES
  - says: No day's eFTP is fitted on the phone, and one an earlier version fitted is cleared.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/fitness/curves_local/daily.rs#clear_fitted_eftp
  - says: No critical power, critical speed or threshold pace is fitted on the phone, and the ones an earlier version fitted are cleared once.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/fitness/curves_local/daily.rs#clear_fitted_figures
  - says: The curves are kept for windows of seven, thirty, forty-two, ninety, a hundred and eighty and three hundred and sixty-five days, and for all time.
    proof: modules/veloqrs/rust/veloqrs/src/net/offline_prefetch.rs#CURVE_DAYS
  - says: The FTP line on the power curve is the cycling FTP the Thresholds page shows, from intervals.icu's sport settings or a file, never an estimate.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/fitness/sport_settings.rs#cycling_ftp
  - says: The chart tells you when its curve was worked out on the phone from your own activities.
    proof: src/features/stats/components/PowerCurveChart.tsx
---

功率曲线回答一个问题：每一段时长里，你保持过的最大功率是多少？配速曲线对跑步和游泳回答同样的问题：每一段距离，你跑（游）得最快是多久？

intervals.icu 提供曲线的地方，Veloq 画的是 intervals.icu 的曲线，连同它的功率模型。它没有提供的活动，Veloq 在手机上算曲线，并在图表上说明这一点。

## 曲线

对每一次活动，Veloq 记下它在 {{fact curves.durations.length}} 个时长上的最佳成绩，从最短的爆发一直到两小时，还有 {{fact curves.distances.length}} 个距离上的最佳成绩。资料库曲线取窗口内所有活动的最佳。窗口是过去 7、30、42、90、180 和 365 天，以及全部时间。

Veloq 对一次活动最多读取 {{fact curves.maxRideHours}} 小时，超过的部分多半是忘了停的录制。缺失的功率读数按零瓦计算。一个读数代表它与下一个读数之间的那些秒，跨过活动时钟通常留下的间隔：取中间的步长，或者反复出现的、最长不超过十秒的步长，所以只在数值变化时才写入、间隔一到八秒的手表，会被当作连续的。更长的间隔，或者记录设备的一次停顿，算作掉线：功率按零瓦计算，心率则中断这一段。对配速来说，快过人体能做到的步长（跑步 12.5 m/s，步行 8 m/s，游泳 4 m/s）是 GPS 定位错误，这次努力会在那里中断，而不是把那一跳算进成绩。 <!-- figure: the gap and speed limits in persistence/fitness/curves_local.rs -->

{{walk fitness-power-curve}}

## 模型

Veloq 自己不拟合任何模型。intervals.icu 提供曲线的地方，它的模型（临界功率、W′ 等，以及跑步的临界速度和 D′）按它发来的样子显示。在手机上算出的曲线只显示你的最佳成绩，没有模型。如果一条曲线原本来自 intervals.icu，但在移除 intervals.icu 之后最佳成绩变了，也一样不显示模型，因为模型已经不再描述这些成绩。

## 估算 FTP

手机上不计算估算 FTP。某一天显示的是 intervals.icu 给出的数字，没有就留空，估算值绝不会被当作你的 FTP。阈值配速也一样：读数只取 intervals.icu 给出的。

以前有个版本会自己拟合这些数字，在一些资料库里留下了残余。下次刷新资料库的数字时，Veloq 会清除它拟合的临界速度，也会清除那些日子上的阈值配速读数：那一天有 intervals.icu 没有提供的跑步或游泳活动。其他读数都保留。

## FTP 线

功率曲线上的虚线 FTP 线标着“FTP setting”。它读的是 {{label thresholds.title}} 显示的骑行 FTP，来自你的 intervals.icu 运动设置或活动文件，绝不是估算值。你在 {{label thresholds.title}} 里输入的数字，只会在 Veloq 自己给那次活动评分的地方移动这条线。intervals.icu 提供 FTP 的地方则不会。

## 只属于 intervals.icu 的部分

有些曲线和数字永远只是 intervals.icu 的：坡度调整配速曲线、W′ 平衡、TRIMP 和压力值、心率恢复，以及额外的功率模型。没有 intervals.icu 的资料库不会显示它们。
