---
title: 调校
description: 五个检测设置，每一个的作用，以及预设。
sidebar:
  order: 4
translatedFrom: 9ae1f792bea992526a9db31af4399608a393a3f6
claims:
  - says: The settings page has three presets, Default, Relaxed and Strict, and each sets all five values.
    proof: src/features/routes/lib/detectionParams.ts#DETECTION_PRESETS
  - says: The sliders cover the range the detector was tested over, and a value outside it is typed in.
    proof: src/features/routes/lib/detectionParams.ts#DETECTION_PARAM_RANGES
  - says: The default split sensitivity is 0.15.
    proof: modules/veloqrs/rust/tracematch/src/sections/mod.rs#default_divergence_threshold
  - says: Proximity has no effect on the catalogue below 100 metres or above 300 metres, and the split sensitivity none below 0.05 or above 0.5.
    proof: src/features/routes/lib/detectionParams.ts#clamp
---

打开 **{{label settings.routesAndSections}}**。有五个值控制检测，三个预设可以一次设好全部：**{{label settings.sectionPresetDefault}}**、**{{label settings.sectionPresetRelaxed}}** 和 **{{label settings.sectionPresetStrict}}**。

{{walk detection-preview}}

| 设置 | 默认值 | 滑块范围 | 作用 |
|---|---|---|---|
| {{label settings.sectionProximityName}} | {{fact sections.proximityMetres}} 米 | {{fact detection.ranges.proximityThreshold.min}} 到 {{fact detection.ranges.proximityThreshold.max}} 米 | 两条轨迹要多近，才算同一条路。 |
| {{label settings.sectionMinLengthName}} | {{fact sections.minLengthMetres}} 米 | {{fact detection.ranges.minSectionLength.min}} 到 {{fact detection.ranges.minSectionLength.max}} 米 | 能成为路段的最短一段。 |
| {{label settings.sectionMaxLengthName}} | {{fact sections.maxLengthMetres}} 米 | {{fact detection.ranges.maxSectionLength.min}} 到 {{fact detection.ranges.maxSectionLength.max}} 米 | 最长的长度，这样路段不会变成一整条路线。 |
| {{label settings.sectionMinActivitiesName}} | {{fact sections.minVisits}} | {{fact detection.ranges.minActivities.min}} 到 {{fact detection.ranges.minActivities.max}} | 一段要成为路段所需的经过次数。 |
| {{label settings.sectionSameTrafficName}} | {{fact sections.divergenceShare}} | {{fact detection.ranges.divergenceThreshold.min}} 到 {{fact detection.ranges.divergenceThreshold.max}} | 岔路要承载多大比例的通行，才会把一个路段拆开。 |

## 设置在哪里不再起作用

检测器分不出有些值的差别。邻近距离低于 {{fact detection.ranges.proximityThreshold.clamp.min}} 米，得到的路段和 {{fact detection.ranges.proximityThreshold.clamp.min}} 米一样，高于 {{fact detection.ranges.proximityThreshold.clamp.max}} 米，则和 {{fact detection.ranges.proximityThreshold.clamp.max}} 米一样。分叉灵敏度在 {{fact detection.ranges.divergenceThreshold.clamp.min}} 以下和 {{fact detection.ranges.divergenceThreshold.clamp.max}} 以上也是一样的。滑块就停在这些点上。你可以输入超出滑块范围的值，应用会提醒你检测器分辨不出它。

## 先预览

设置界面可以预览一次重新扫描。选一个预设，或者松开一个滑块，预览会数出有多少路段保持不变、有变化、新出现和消失。在你确认保留结果之前，什么都不会写入。

{{gallery preview-diff-strip after-rescan}}

决定一对活动是不是同一条路线的那些距离，不是设置项。它们在[常量](../constants/)里。
