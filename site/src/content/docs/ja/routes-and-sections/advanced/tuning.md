---
title: チューニング
description: 5 つの検出設定、それぞれの働き、プリセット。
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
**{{label settings.routesAndSections}}** を開きます。検出を決める値は 5 つあり、3 つのプリセットがそのすべてを一度に設定します。**{{label settings.sectionPresetDefault}}**、**{{label settings.sectionPresetRelaxed}}**、**{{label settings.sectionPresetStrict}}** です。

{{walk detection-preview}}

| 設定 | 既定値 | スライダーの範囲 | 働き |
|---|---|---|---|
| {{label settings.sectionProximityName}} | {{fact sections.proximityMetres}} m | {{fact detection.ranges.proximityThreshold.min}} から {{fact detection.ranges.proximityThreshold.max}} m | 2 つのトラックが同じ道とみなされるのに、どのくらい近い必要があるか。 |
| {{label settings.sectionMinLengthName}} | {{fact sections.minLengthMetres}} m | {{fact detection.ranges.minSectionLength.min}} から {{fact detection.ranges.minSectionLength.max}} m | セクションになれる最短の区間。 |
| {{label settings.sectionMaxLengthName}} | {{fact sections.maxLengthMetres}} m | {{fact detection.ranges.maxSectionLength.min}} から {{fact detection.ranges.maxSectionLength.max}} m | 最長。セクションがルート全体になってしまわないようにします。 |
| {{label settings.sectionMinActivitiesName}} | {{fact sections.minVisits}} | {{fact detection.ranges.minActivities.min}} から {{fact detection.ranges.minActivities.max}} | 区間がセクションになるのに必要な通過回数。 |
| {{label settings.sectionSameTrafficName}} | {{fact sections.divergenceShare}} | {{fact detection.ranges.divergenceThreshold.min}} から {{fact detection.ranges.divergenceThreshold.max}} | 分岐がセクションを分けるために担うべき交通量の割合。 |

## 設定が効かなくなるところ

検出器が見分けられない値があります。近接が {{fact detection.ranges.proximityThreshold.clamp.min}} m を下回ると {{fact detection.ranges.proximityThreshold.clamp.min}} m と同じセクションになり、{{fact detection.ranges.proximityThreshold.clamp.max}} m を上回ると {{fact detection.ranges.proximityThreshold.clamp.max}} m と同じになります。分割の感度は、{{fact detection.ranges.divergenceThreshold.clamp.min}} より下と {{fact detection.ranges.divergenceThreshold.clamp.max}} より上では同じです。スライダーはその点で止まります。スライダーの範囲外の値も入力でき、その場合、アプリは検出器がそれを区別しないと警告します。

## まずプレビュー

設定画面では、再スキャンのプレビューを見られます。プリセットを選ぶか、スライダーを放すと、プレビューが、そのまま残るセクション、変わるセクション、現れるセクション、消えるセクションの数を数えます。結果を保存するまで、何も書き込まれません。

{{gallery preview-diff-strip after-rescan}}

2 つのアクティビティが同じルートかどうかを決める距離は、設定ではありません。[定数](../constants/)にあります。
