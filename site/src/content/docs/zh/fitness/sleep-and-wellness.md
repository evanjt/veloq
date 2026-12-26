---
title: 睡眠与健康数据
description: 你的 HRV、静息心率、睡眠、体重、步数和 Garmin 数据从哪里来，趋势线如何平滑，以及怎么选择来源。
sidebar:
  order: 5
translatedFrom: a5a39684936f3d5857434f4f8e4d22ab82a533f0
claims:
  - says: The wellness card charts five measures, HRV, resting heart rate, sleep, sleep score and weight.
    proof: src/features/wellness/components/WellnessTrendsChart.tsx
  - says: The card also draws steps, VO2max, body fat, Body Battery, Garmin stress, respiration and pulse ox, each only when a day holds it.
    proof: src/features/wellness/components/WellnessTrendsChart.tsx#EXTRA_FIGURES
  - says: A day selected on the activity calendar lists the same extra figures after the logged values.
    proof: src/features/fitness/lib/calendarDayReadout.ts#LOGGED_ORDER
  - says: The card is absent when no source gives wellness.
    proof: src/features/wellness/hooks/useHasWellnessSource.ts
  - says: The wellness order screen offers each connector Up and Down, and a way to take wellness from one only.
    proof: src/features/settings/components/WellnessConnectorOrder.tsx
  - says: Each wellness figure is taken from the first source in the order that has it.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/wellness_resolve.rs#resolve_day
  - says: HRV measured by different methods is labelled and never mixed in one trend.
    proof: src/features/wellness/lib/wellnessSourceCopy.ts
  - says: Smoothing offers Auto and a choice of window, and Auto widens with the range.
    proof: src/shared/math/smoothing.ts
---

体能图表下面有一张卡片，显示你身体的状况：**{{label metrics.hrv}}**、**{{label wellness.restingHR}}**、**{{label wellness.sleep}}**、**{{label wellness.sleepScore}}** 和 **{{label wellness.weight}}**。

{{walk fitness-wellness}}

如果没有任何来源给 Veloq 提供健康数据，这张卡片就根本不会出现。选一个范围，每一行都会显示这个范围内的最低、最高和平均值。拖动可以读某一天。

## 每个数字从哪里来

有四样东西可以提供健康数据：intervals.icu、Garmin 连接、Android 上的 Health Connect，以及 iPhone 和 iPad 上的 Apple 健康。对每一天，Veloq 从**你的顺序里第一个有这个数字的来源**取这个数字。同一天里，HRV 可以来自 Garmin，而体重来自 intervals.icu。体重在这四个来源之后，还会读你导入的活动文件。

默认顺序是 intervals.icu、Garmin、Health Connect、Apple 健康。打开两个或更多连接器后，账户页面上会出现一个 **{{label sources.wellnessOrder.title}}** 控件。可以把某个连接器上移或下移，或者把 **{{label sources.wellnessOrder.useFrom}}** 设为某一个连接器。

各自能提供什么：

- **Garmin**（需要你的 Garmin 密钥）：静息心率、以昨晚平均值表示的 HRV、睡眠、睡眠评分、体重、体脂、VO2max 和步数。只有 Garmin 还提供 Body Battery、它自己的压力、呼吸和血氧。
- **Health Connect**（Android）：静息心率、HRV、睡眠和体重。
- **Apple 健康**（iPhone 和 iPad）：静息心率、HRV、睡眠、体重和步数。
- **intervals.icu** 是肌肉酸痛、疲劳、压力、情绪和动力的唯一来源。

## 步数和 Garmin 的数据

在这五项指标下面，卡片会为你的日子里有数据的下列每一项各加一行：**{{label wellness.steps}}**、**{{label wellness.vo2max}}**、**{{label wellness.bodyFat}}**、**{{label wellness.bodyBattery}}**、**{{label wellness.garminStress}}**、**{{label wellness.respiration}}** 和 **{{label wellness.pulseOx}}**。这个范围内没有数据的行会被略去。拖到某一天，卡片会说明那天的步数和 VO2max 来自哪里，并指出哪些数字是 Garmin 的。

**{{label wellness.garminStress}}** 是手表测到的。它不是你在 intervals.icu 上自己记录的压力评分，两者绝不会放在同一行。在活动日历上选中某一天时，也会出现同样的数据。

## HRV 不是一个统一的数字

Garmin、Apple 健康和其他来源测量 HRV 的方式各不相同。Veloq 会给每一种标注（“HRV, overnight average”“HRV by SDNN”）。如果你的来源在中途改变了测量方法，每个读数仍然会画出来，但线会在方法变化处断开，平滑也不会跨过断点。行旁边的范围和平均值，针对的是当前显示那一天所用的方法。

## 平滑

每天的读数有噪声。点平滑标签，可以选 **{{label wellness.smoothingNone}}**、3 到 28 天的窗口，或 **{{label wellness.smoothingAuto}}**。自动模式在一周内不平滑，范围越大窗口越宽。线是平滑过的，但你拖到某一天时，读到的是那天自己的数值。

## 摘要上的箭头

在摘要卡片和小组件上，箭头把今天与一天前最近的读数做比较（体重是一周前）。它需要有更早的读数可比，并且会忽略小到没有意义的变化：HRV 2 ms、静息心率 1 bpm、体重 0.3 kg。体重、疲劳和状态从不显示为更好或更差。
