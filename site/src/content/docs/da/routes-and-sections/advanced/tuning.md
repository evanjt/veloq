---
title: Finjustering
description: De fem registreringsindstillinger, hvad hver gør, og forudindstillingerne.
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

Åbn **{{label settings.routesAndSections}}**. Fem værdier styrer registreringen, og tre forudindstillinger sætter dem alle på én gang: **{{label settings.sectionPresetDefault}}**, **{{label settings.sectionPresetRelaxed}}** og **{{label settings.sectionPresetStrict}}**.

{{walk detection-preview}}

| Indstilling | Standard | Sliderens interval | Hvad den gør |
|---|---|---|---|
| {{label settings.sectionProximityName}} | {{fact sections.proximityMetres}} m | {{fact detection.ranges.proximityThreshold.min}} til {{fact detection.ranges.proximityThreshold.max}} m | Hvor tæt to spor skal ligge for at tælle som den samme vej. |
| {{label settings.sectionMinLengthName}} | {{fact sections.minLengthMetres}} m | {{fact detection.ranges.minSectionLength.min}} til {{fact detection.ranges.minSectionLength.max}} m | Det korteste stykke, der kan være en strækning. |
| {{label settings.sectionMaxLengthName}} | {{fact sections.maxLengthMetres}} m | {{fact detection.ranges.maxSectionLength.min}} til {{fact detection.ranges.maxSectionLength.max}} m | Det længste, så en strækning aldrig bliver en hel rute. |
| {{label settings.sectionMinActivitiesName}} | {{fact sections.minVisits}} | {{fact detection.ranges.minActivities.min}} til {{fact detection.ranges.minActivities.max}} | Besøg, der skal til, før et stykke er en strækning. |
| {{label settings.sectionSameTrafficName}} | {{fact sections.divergenceShare}} | {{fact detection.ranges.divergenceThreshold.min}} til {{fact detection.ranges.divergenceThreshold.max}} | Den andel af trafikken, en gaffel skal bære for at dele en strækning. |

## Hvor en indstilling holder op med at betyde noget

Detektoren kan ikke skelne nogle værdier fra hinanden. Nærhed under {{fact detection.ranges.proximityThreshold.clamp.min}} m giver de samme strækninger som {{fact detection.ranges.proximityThreshold.clamp.min}} m, og over {{fact detection.ranges.proximityThreshold.clamp.max}} m de samme som {{fact detection.ranges.proximityThreshold.clamp.max}} m. Delingsfølsomheden er den samme under {{fact detection.ranges.divergenceThreshold.clamp.min}} og over {{fact detection.ranges.divergenceThreshold.clamp.max}}. Sliderne stopper ved de punkter. Du kan skrive en værdi uden for sliderens interval, og appen advarer dig om, at detektoren ikke skelner den.

## Forhåndsvis først

Indstillingsskærmen kan forhåndsvise en ny gennemsøgning. Vælg en forudindstilling eller slip en slider, og forhåndsvisningen tæller, hvor mange strækninger der forbliver, som de er, ændrer sig, dukker op og forsvinder. Intet skrives, før du beholder resultatet.

{{gallery preview-diff-strip after-rescan}}

De afstande, der afgør, om et par aktiviteter er den samme rute, er ikke indstillinger. De står under [konstanter](../constants/).
