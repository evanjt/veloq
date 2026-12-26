---
title: 阈值与个人资料
description: 你的 FTP、心率和区间从哪里来，以谁的数字为准，以及没有人提供时会显示什么。
sidebar:
  order: 7
translatedFrom: 4c595938091e3d8244fb5544c01a945bff95b278
claims:
  - says: A threshold is read for the day of the activity.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/fitness/sport_settings.rs#thresholds_for
  - says: A figure no source gives is blank, never estimated.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/fitness/sport_settings.rs#thresholds_for
  - says: Zone edges are the sport settings', else the defaults.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/fitness/zone_settings.rs#zone_bounds
  - says: The Thresholds and profile screen is a row in Settings.
    proof: src/features/settings/screens/SettingsTabScreen.tsx
  - says: An activity's time in each zone is counted against the zones cut from the thresholds.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/fitness/ride_metrics.rs#settle_zone_times
---

你的活动是按你的阈值来评分的：你大约能坚持一小时的功率、心率或配速。把它们大致设对，你的负荷、区间和状态才有意义。

Veloq 从你的各个来源获取这些数值。你不需要在 Veloq 里输入。在设置的 **{{label settings.groupCollects}}** 下打开 **{{label thresholds.title}}**，可以看到每个数值和它的来源。你也可以从趋势页面上空的阈值卡片进入，或者从活动心率区间上那条要你填最大心率的提示进入。

{{walk settings-thresholds}}

打开页面顶部的 **{{label thresholds.changes.title}}**，可以看到你的 FTP、阈值心率、最大心率和阈值配速每一次变化的带日期的列表，按运动分组，最新的在前。点一项变化，会打开第一个带有这个数值的活动。如果有些活动没有下载，列表会说更早的变化可能缺失。

第一项按变更后的 FTP、阈值心率或最大心率打分的活动，会在它的 **{{label activity.places.title}}** 面板里的 **{{label activity.places.changes.scored.title}}** 下说明这一点。里面只给出这个数值和之前的那个，不多说别的。

## 里面有什么

- **{{label thresholds.profileHeading}}：**姓名、性别、出生日期、体重和静息心率。
- **体能和疲劳的天数，**intervals.icu 有的话取自它。它们起什么作用，见[读懂体能、疲劳和状态](../fitness-fatigue-and-form/)。
- **骑行、跑步和游泳：**FTP、阈值心率、最大心率和阈值配速。
- 功率、心率和配速的**区间边界**。

每一行显示它的数值，下面一行写出来源，比如 {{label thresholds.profileSource.intervals}}。其他来源也给出的数值会列在第一个旁边。

## 修改数值

在它的来源处修改，比如 intervals.icu 或 Garmin。Veloq 会在下次同步时读到新的数值。

## 以谁的数字为准

对于某一天的一次活动，Veloq 取下面这些里它有的第一个：

1. 按顺序的某个来源：intervals.icu、Garmin、活动文件、手机、Health Connect、Apple 健康。如何改变顺序，见[哪个数字优先](../../sources/advanced/which-figure-wins/)。
2. 对静息心率和体重，取最新的一天的健康数据。

## 没有人提供时

以上都没有的话，这个数值就是空白。Veloq 不会根据你的活动估算阈值。没有数值的行不显示数值，也没有来源行。

阈值能给出的是区间时间：一次活动在每个区间里的时间，是按照由它划出来的区间来统计的。负荷并不来自阈值。它是 intervals.icu 的，所以 intervals.icu 没有的活动不显示负荷，而不是显示一个猜的数。

## 区间

区间默认是按你的阈值划分的：功率按你的 FTP，心率按你的最大心率，配速按你的阈值。区间边界来自 intervals.icu 里的运动设置。没有设置的地方，Veloq 用它的默认值。已经带有 intervals.icu 区间的活动会保留它们。

默认的边界和完整的顺序，见[阈值和区间](../advanced/thresholds-and-zones/)。
