---
title: 阈值与区间
description: Veloq 用哪个 FTP、心率和配速来评判一次活动，每个数字从哪里来，以及区间的边界在哪里。
sidebar:
  order: 4
translatedFrom: dd31a0905cee8788e40d40344ee4ecfa5ad7a8fc
claims:
  - says: A threshold is read for the day of the activity.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/fitness/sport_settings.rs#thresholds_for
  - says: The library's sources are tried in order, then the newest wellness day for resting heart rate and weight. A figure none of them gives is blank, never estimated.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/fitness/sport_settings.rs#thresholds_for
  - says: The default source order is intervals.icu, Garmin, files, the phone, Health Connect and Apple Health, and your wellness connector order comes first when you set one.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/wellness_order.rs#threshold_order
  - says: An activity's heart rate zones fall back to an assumed maximum when no source carries one.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/screens/zones.rs#DEFAULT_MAX_HR
  - says: Zone edges are the sport settings', else the defaults.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/fitness/zone_settings.rs#zone_bounds
  - says: The default power zones are percentages of FTP, with an open top zone.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/fitness/zone_settings.rs#DEFAULT_POWER_ZONE_PERCENTS
  - says: The default pace zones are percentages of threshold speed, with an open top zone.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/fitness/zone_settings.rs#DEFAULT_PACE_ZONE_PERCENTS
  - says: The default heart rate zones are fractions of maximum heart rate.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/screens/zones.rs#DEFAULT_HR_ZONE_UPPER_FRACTIONS
---

Veloq 按阈值来评判一次活动：功率看你的 FTP，心率看你的阈值心率和最大心率，配速看你的阈值配速。这一页说明它取哪个数字，以及区间是怎么从这个数字划分出来的。

这些数字来自你的各个来源。你可以在设置的{{label settings.groupCollects}}下，打开 **{{label thresholds.title}}** 看到它们。这个页面是只读的。想改一个值，就到它的来源那里改。

{{walk settings-thresholds}}

## 用的是哪个数字

数字是按活动当天读取的，不是按今天。对一次活动的一个数字，Veloq 取下面这些里第一个有值的：

1. 资料库的各个来源，按顺序。默认顺序是 intervals.icu、Garmin、导入的文件、手机、Health Connect 和 Apple 健康。如果你设置了健康数据连接器的顺序，[它排在最前面](../../../sources/advanced/which-figure-wins/)。
2. 最新的一天的健康数据，用于静息心率和体重。

intervals.icu 用它评过分的那些活动来标注你的 FTP、阈值心率和最大心率的日期。对两次这样的活动之间的某一天，它给出这一天当天或之前较新的那一次的数字。从它最新的那一次起，它给出它的运动设置。对第一次之前的某一天，由另一个来源在那一天之前给出的数字优先，所以来自 Garmin 或文件的较早的活动，是按它当时的 FTP 评判的，不是按今天的。

这些都没有值时，这个数字就留空。Veloq 不会根据你的活动去估算阈值，所以没有来源给出的数字绝不会被补上。

没有任何来源给出最大心率的活动，心率区间会假定为 {{fact thresholds.assumedMaxHr}} bpm，卡片会说明这一点。

### 每个值显示在哪里

页面上的每一行显示数值，以及给出这个数值的来源。不止一个来源给出数值时，其他的列在第一个旁边。没有来源给出的数字不显示数值。

## 区间

区间的边界来自 intervals.icu 的运动设置，没有设置的地方，用下面这些默认值。

| 区间 | 上边界                          | 占比的基准 |
| ---- | ------------------------------- | ---------- |
| 功率 | {{fact zones.power}}，然后不设上限 | FTP        |
| 心率 | {{fact zones.heartRate}}        | 最大心率   |
| 配速 | {{fact zones.pace}}，然后不设上限  | 阈值速度   |
