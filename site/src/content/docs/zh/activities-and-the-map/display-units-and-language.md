---
title: 显示、单位与语言
description: 浅色与深色、公制与英制、状态如何显示、你的主要运动，以及 Veloq 支持的语言。
sidebar:
  order: 9
translatedFrom: be3a3ce3c6ea82b91d30db16b1d636d511f0a44c
claims:
  - says: Appearance is System, Light or Dark.
    proof: src/features/settings/components/DisplaySettings.tsx
  - says: Units are Auto, Metric or Imperial, and Auto follows intervals.icu's setting when there is one and the phone's otherwise.
    proof: src/shared/app/UnitPreferenceStore.ts
  - says: Form can be shown as Auto, Absolute or Percent, and its row is drawn only when a connected source brings fitness.
    proof: src/features/settings/components/DisplaySettings.tsx
  - says: The primary sport is Cycling, Running or Swimming.
    proof: src/features/settings/components/DisplaySettings.tsx
  - says: Text follows the phone's size, grids and chart labels stop growing at 1.3 times, and from 2 times grids go to one column.
    proof: src/shared/ui/useLargeText.ts
  - says: Veloq is in seventeen locales, with System following the phone.
    proof: src/i18n/types.ts
---

**{{label settings.display}}** 是“设置”里“外观”下的第一行。

{{walk settings-display}}

## 主题

**跟随系统**、**浅色**或**深色**。跟随系统就是听手机的。

## 单位

**{{label settings.units}}**：自动、公制或英制。如果你在 intervals.icu 上设置过单位，自动就跟随它。否则跟随手机；手机没有指明时，则看地区：美国、利比里亚和缅甸用英制。

## 状态

**{{label settings.formDisplay}}** 决定状态怎么写：自动、绝对数值，或百分比。状态来自 intervals.icu，所以没有 intervals.icu 账号时是空白的。

## 主要运动

**{{label settings.primarySport}}**：骑行、跑步或游泳。Veloq 把这项运动当作你的主项。

## 语言

**{{label settings.language}}** 列出了丹麦语、德语（德国和瑞士）、英语（澳大利亚、英国和美国）、西班牙语（西班牙和拉丁美洲）、法语、意大利语、日语、荷兰语、波兰语、葡萄牙语（葡萄牙和巴西）和简体中文，还有**跟随系统**，它跟着手机走。把各地区版本都算上，一共十七种。澳大利亚英语和瑞士德语是特意用当地口吻写的。

## 按你的方式阅读

文字会跟随你在手机上设置的大小。数字网格、图表标签和标签栏最大只放大到 1.3 倍，这样既清楚又不会跑位。超过之后，网格会少一列，到两倍大小时变成一列。按钮在 iPhone 上至少 44 点，在 Android 上至少 48。减少动态效果的设置会被遵守，地图也不例外。 <!-- figure: the tap target sizes in theme/spacing.ts and the 1.3 and 2 times steps in DenseText and useLargeText -->

图表会把各个数据点读给屏幕阅读器听，**显示数据**可以把任何图表变成表格。地图上的聚合点会连同数量一起播报。

在平板或展开的折叠屏手机上，地图页面会把面板放在地图旁边，在 iOS 上这些窗口会随设备旋转。手机保持竖屏，只有全屏查看图表时除外。
