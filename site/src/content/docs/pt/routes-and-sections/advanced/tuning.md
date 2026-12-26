---
title: Ajustes finos
description: Os cinco ajustes de detecção, o que cada um faz e as predefinições.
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

Abra **{{label settings.routesAndSections}}**. Cinco valores guiam a detecção, e três predefinições ajustam todos de uma vez: **{{label settings.sectionPresetDefault}}**, **{{label settings.sectionPresetRelaxed}}** e **{{label settings.sectionPresetStrict}}**.

{{walk detection-preview}}

| Ajuste | Padrão | Faixa do controle | O que faz |
|---|---|---|---|
| {{label settings.sectionProximityName}} | {{fact sections.proximityMetres}} m | {{fact detection.ranges.proximityThreshold.min}} a {{fact detection.ranges.proximityThreshold.max}} m | Quão perto dois trajetos precisam estar para contar como a mesma estrada. |
| {{label settings.sectionMinLengthName}} | {{fact sections.minLengthMetres}} m | {{fact detection.ranges.minSectionLength.min}} a {{fact detection.ranges.minSectionLength.max}} m | O menor trecho que pode ser uma seção. |
| {{label settings.sectionMaxLengthName}} | {{fact sections.maxLengthMetres}} m | {{fact detection.ranges.maxSectionLength.min}} a {{fact detection.ranges.maxSectionLength.max}} m | O maior, para que uma seção nunca vire uma rota inteira. |
| {{label settings.sectionMinActivitiesName}} | {{fact sections.minVisits}} | {{fact detection.ranges.minActivities.min}} a {{fact detection.ranges.minActivities.max}} | Visitas necessárias para um trecho ser uma seção. |
| {{label settings.sectionSameTrafficName}} | {{fact sections.divergenceShare}} | {{fact detection.ranges.divergenceThreshold.min}} a {{fact detection.ranges.divergenceThreshold.max}} | A parcela do tráfego que uma bifurcação precisa levar para dividir uma seção. |

## Onde um ajuste deixa de fazer diferença

O detector não consegue distinguir alguns valores. Proximidade abaixo de {{fact detection.ranges.proximityThreshold.clamp.min}} m dá as mesmas seções que {{fact detection.ranges.proximityThreshold.clamp.min}} m, e acima de {{fact detection.ranges.proximityThreshold.clamp.max}} m as mesmas que {{fact detection.ranges.proximityThreshold.clamp.max}} m. A sensibilidade de divisão é a mesma abaixo de {{fact detection.ranges.divergenceThreshold.clamp.min}} e acima de {{fact detection.ranges.divergenceThreshold.clamp.max}}. Os controles param nesses pontos. Você pode digitar um valor fora da faixa do controle, e o app avisa que o detector não o distingue.

## Veja antes

A tela de ajustes pode mostrar uma prévia de uma nova varredura. Escolha uma predefinição ou solte um controle, e a prévia conta quantas seções ficam como estão, mudam, aparecem e somem. Nada é gravado até você manter o resultado.

{{gallery preview-diff-strip after-rescan}}

As distâncias que decidem se um par de atividades é a mesma rota não são ajustes. Elas estão em [constantes](../constants/).
