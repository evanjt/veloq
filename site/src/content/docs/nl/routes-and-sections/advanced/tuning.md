---
title: Afstellen
description: De vijf detectie-instellingen, wat elk doet en de presets.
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

Open **{{label settings.routesAndSections}}**. Vijf waarden sturen de detectie, en drie presets zetten ze allemaal tegelijk: **{{label settings.sectionPresetDefault}}**, **{{label settings.sectionPresetRelaxed}}** en **{{label settings.sectionPresetStrict}}**.

{{walk detection-preview}}

| Instelling | Standaard | Bereik van de schuif | Wat het doet |
|---|---|---|---|
| {{label settings.sectionProximityName}} | {{fact sections.proximityMetres}} m | {{fact detection.ranges.proximityThreshold.min}} tot {{fact detection.ranges.proximityThreshold.max}} m | Hoe dicht twee tracks bij elkaar moeten liggen om als dezelfde weg te tellen. |
| {{label settings.sectionMinLengthName}} | {{fact sections.minLengthMetres}} m | {{fact detection.ranges.minSectionLength.min}} tot {{fact detection.ranges.minSectionLength.max}} m | Het kortste stuk dat een sectie kan zijn. |
| {{label settings.sectionMaxLengthName}} | {{fact sections.maxLengthMetres}} m | {{fact detection.ranges.maxSectionLength.min}} tot {{fact detection.ranges.maxSectionLength.max}} m | Het langste, zodat een sectie nooit een hele route wordt. |
| {{label settings.sectionMinActivitiesName}} | {{fact sections.minVisits}} | {{fact detection.ranges.minActivities.min}} tot {{fact detection.ranges.minActivities.max}} | Bezoeken die nodig zijn voor een stuk een sectie is. |
| {{label settings.sectionSameTrafficName}} | {{fact sections.divergenceShare}} | {{fact detection.ranges.divergenceThreshold.min}} tot {{fact detection.ranges.divergenceThreshold.max}} | Het aandeel verkeer dat een splitsing moet dragen om een sectie te splitsen. |

## Waar een instelling niet meer uitmaakt

De detector kan sommige waarden niet uit elkaar houden. Nabijheid onder {{fact detection.ranges.proximityThreshold.clamp.min}} m geeft dezelfde secties als {{fact detection.ranges.proximityThreshold.clamp.min}} m, en boven {{fact detection.ranges.proximityThreshold.clamp.max}} m dezelfde als {{fact detection.ranges.proximityThreshold.clamp.max}} m. Splitsgevoeligheid is hetzelfde onder {{fact detection.ranges.divergenceThreshold.clamp.min}} en boven {{fact detection.ranges.divergenceThreshold.clamp.max}}. De schuiven stoppen op die punten. Je kunt een waarde buiten het bereik van de schuif intypen, en de app waarschuwt je dat de detector die niet onderscheidt.

## Eerst een voorbeeld

Het instellingenscherm kan een nieuwe scan voorvertonen. Kies een preset of laat een schuif los, en het voorbeeld telt hoeveel secties blijven zoals ze zijn, veranderen, verschijnen en verdwijnen. Er wordt niets opgeslagen tot je het resultaat bewaart.

{{gallery preview-diff-strip after-rescan}}

De afstanden die bepalen of een paar activiteiten dezelfde route is, zijn geen instellingen. Ze staan in [constanten](../constants/).
