---
title: Regolazione
description: Le cinque impostazioni di rilevamento, cosa fa ognuna e i preset.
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

Apri **{{label settings.routesAndSections}}**. Cinque valori guidano il rilevamento, e tre preset li impostano tutti insieme: **{{label settings.sectionPresetDefault}}**, **{{label settings.sectionPresetRelaxed}}** e **{{label settings.sectionPresetStrict}}**.

{{walk detection-preview}}

| Impostazione | Predefinito | Intervallo dello slider | Cosa fa |
|---|---|---|---|
| {{label settings.sectionProximityName}} | {{fact sections.proximityMetres}} m | da {{fact detection.ranges.proximityThreshold.min}} a {{fact detection.ranges.proximityThreshold.max}} m | Quanto vicini devono stare due tracciati per contare come la stessa strada. |
| {{label settings.sectionMinLengthName}} | {{fact sections.minLengthMetres}} m | da {{fact detection.ranges.minSectionLength.min}} a {{fact detection.ranges.minSectionLength.max}} m | Il tratto più corto che può essere una sezione. |
| {{label settings.sectionMaxLengthName}} | {{fact sections.maxLengthMetres}} m | da {{fact detection.ranges.maxSectionLength.min}} a {{fact detection.ranges.maxSectionLength.max}} m | Il più lungo, perché una sezione non diventi mai un intero percorso. |
| {{label settings.sectionMinActivitiesName}} | {{fact sections.minVisits}} | da {{fact detection.ranges.minActivities.min}} a {{fact detection.ranges.minActivities.max}} | Visite necessarie prima che un tratto sia una sezione. |
| {{label settings.sectionSameTrafficName}} | {{fact sections.divergenceShare}} | da {{fact detection.ranges.divergenceThreshold.min}} a {{fact detection.ranges.divergenceThreshold.max}} | La quota di traffico che un bivio deve portare per spezzare una sezione. |

## Dove un'impostazione smette di contare

Il rilevatore non distingue alcuni valori. Una prossimità sotto {{fact detection.ranges.proximityThreshold.clamp.min}} m dà le stesse sezioni di {{fact detection.ranges.proximityThreshold.clamp.min}} m, e sopra {{fact detection.ranges.proximityThreshold.clamp.max}} m le stesse di {{fact detection.ranges.proximityThreshold.clamp.max}} m. La sensibilità di divisione è la stessa sotto {{fact detection.ranges.divergenceThreshold.clamp.min}} e sopra {{fact detection.ranges.divergenceThreshold.clamp.max}}. Gli slider si fermano in quei punti. Puoi digitare un valore fuori dall'intervallo dello slider, e l'app ti avvisa che il rilevatore non lo distingue.

## Prima l'anteprima

La schermata delle impostazioni può mostrare un'anteprima di una nuova scansione. Scegli un preset o lascia andare uno slider, e l'anteprima conta quante sezioni restano come sono, cambiano, compaiono e spariscono. Non viene scritto nulla finché non tieni il risultato.

{{gallery preview-diff-strip after-rescan}}

Le distanze che decidono se una coppia di attività è lo stesso percorso non sono impostazioni. Stanno nelle [costanti](../constants/).
