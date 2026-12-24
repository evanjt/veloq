---
title: Feinabstimmung
description: Die fünf Einstellungen der Erkennung, was jede tut, und die Voreinstellungen.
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

Öffne **{{label settings.routesAndSections}}**. Fünf Werte steuern die Erkennung, und drei Voreinstellungen setzen alle auf einmal: **{{label settings.sectionPresetDefault}}**, **{{label settings.sectionPresetRelaxed}}** und **{{label settings.sectionPresetStrict}}**.

{{walk detection-preview}}

| Einstellung | Standard | Reglerbereich | Was sie tut |
|---|---|---|---|
| {{label settings.sectionProximityName}} | {{fact sections.proximityMetres}} m | {{fact detection.ranges.proximityThreshold.min}} bis {{fact detection.ranges.proximityThreshold.max}} m | Wie nah zwei Spuren sein müssen, um als dieselbe Straße zu gelten. |
| {{label settings.sectionMinLengthName}} | {{fact sections.minLengthMetres}} m | {{fact detection.ranges.minSectionLength.min}} bis {{fact detection.ranges.minSectionLength.max}} m | Das kürzeste Stück, das ein Abschnitt sein kann. |
| {{label settings.sectionMaxLengthName}} | {{fact sections.maxLengthMetres}} m | {{fact detection.ranges.maxSectionLength.min}} bis {{fact detection.ranges.maxSectionLength.max}} m | Das längste, damit ein Abschnitt nie zur ganzen Route wird. |
| {{label settings.sectionMinActivitiesName}} | {{fact sections.minVisits}} | {{fact detection.ranges.minActivities.min}} bis {{fact detection.ranges.minActivities.max}} | Besuche, die nötig sind, bevor ein Stück ein Abschnitt ist. |
| {{label settings.sectionSameTrafficName}} | {{fact sections.divergenceShare}} | {{fact detection.ranges.divergenceThreshold.min}} bis {{fact detection.ranges.divergenceThreshold.max}} | Der Anteil am Verkehr, den eine Gabelung tragen muss, um einen Abschnitt zu teilen. |

## Wo eine Einstellung nichts mehr ausmacht

Manche Werte kann die Erkennung nicht unterscheiden. Eine Nähe unter {{fact detection.ranges.proximityThreshold.clamp.min}} m ergibt dieselben Abschnitte wie {{fact detection.ranges.proximityThreshold.clamp.min}} m, und über {{fact detection.ranges.proximityThreshold.clamp.max}} m dieselben wie {{fact detection.ranges.proximityThreshold.clamp.max}} m. Die Teilungsempfindlichkeit ist unter {{fact detection.ranges.divergenceThreshold.clamp.min}} und über {{fact detection.ranges.divergenceThreshold.clamp.max}} gleich. Die Regler enden an diesen Punkten. Du kannst einen Wert außerhalb des Reglerbereichs eintippen, und die App warnt dich, dass die Erkennung ihn nicht unterscheidet.

## Erst die Vorschau

Der Einstellungsbildschirm kann einen neuen Scan vorab zeigen. Wähle eine Voreinstellung oder lass einen Regler los, und die Vorschau zählt, wie viele Abschnitte bleiben, wie sie sind, sich ändern, neu entstehen und wegfallen. Geschrieben wird nichts, bis du das Ergebnis übernimmst.

{{gallery preview-diff-strip after-rescan}}

Die Abstände, die entscheiden, ob ein Paar Aktivitäten dieselbe Route ist, sind keine Einstellungen. Sie stehen unter [Konstanten](../constants/).
