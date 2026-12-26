---
title: 从 0.4 升级
description: 从 0.4 升级时有哪些变化、哪些保持原样，以及每项变化在哪里说明。
sidebar:
  order: 5
translatedFrom: 894dec1863f8e9c536f023bb52b8a2d57f840e43
claims:
  - says: Removing a source keeps the data it brought into the library.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/library/sources.rs
  - says: Form reads as absolute, as a percent of fitness, or on Auto, which follows the intervals.icu profile.
    proof: src/app/display-settings.tsx
---

升级后，你的资料库会保留在手机上。intervals.icu 的用法和以前一样。下面是值得了解的变化。

## 新增内容

- **更多来源。** Garmin、Apple Health 或 Health Connect，以及你自己的文件，都可以与 intervals.icu 并存。[来源](../../sources/)说明了每个来源如何填充资料库。移除某个来源，它带来的数据会保留。
- **哪个来源优先。** 健康数据的顺序决定了两个来源给出同一项数据时采用哪一个。[哪个数据胜出](../../sources/advanced/which-figure-wins/)解释了这条规则。
- **以体能占比显示状态。** 把 **{{label settings.formDisplay}}** 设为百分比（在 **{{label settings.display}}** 下），或保持“自动”以跟随 intervals.icu。[体能、疲劳与状态](../../fitness/fitness-fatigue-and-form/)解释了这些数字。
- **备份会等待恢复密钥。** 保存一次密钥后，每日备份就会继续。[恢复密钥](../../backup-and-privacy/recovery-key/)说明了做法。

{{walk settings-display}}

## 有哪些改变

- 海拔只取自设备记录的数据。海拔剖面、坡度和爬坡最佳成绩的读数可能会不同。
- 经过次数会在首次打开时重新统计，路段可能会在下次检测时移动。
- 有些数字的算法不同了：阈值配速、平均速度、最高功率区间和滚动周期。

## 移除了什么

- 每个活动的 GPX 或 GeoJSON 导出。
- 活动上的“扫描匹配”。
