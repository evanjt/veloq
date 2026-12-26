---
title: Réglages
description: Les cinq réglages de la détection, ce que fait chacun, et les préréglages.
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

Ouvre **{{label settings.routesAndSections}}**. Cinq valeurs pilotent la détection, et trois préréglages les fixent toutes d'un coup : **{{label settings.sectionPresetDefault}}**, **{{label settings.sectionPresetRelaxed}}** et **{{label settings.sectionPresetStrict}}**.

{{walk detection-preview}}

| Réglage | Par défaut | Plage du curseur | Ce qu'il fait |
|---|---|---|---|
| {{label settings.sectionProximityName}} | {{fact sections.proximityMetres}} m | {{fact detection.ranges.proximityThreshold.min}} à {{fact detection.ranges.proximityThreshold.max}} m | À quelle distance deux traces doivent être pour compter comme la même route. |
| {{label settings.sectionMinLengthName}} | {{fact sections.minLengthMetres}} m | {{fact detection.ranges.minSectionLength.min}} à {{fact detection.ranges.minSectionLength.max}} m | Le tronçon le plus court qui peut être une section. |
| {{label settings.sectionMaxLengthName}} | {{fact sections.maxLengthMetres}} m | {{fact detection.ranges.maxSectionLength.min}} à {{fact detection.ranges.maxSectionLength.max}} m | Le plus long, pour qu'une section ne devienne jamais un itinéraire entier. |
| {{label settings.sectionMinActivitiesName}} | {{fact sections.minVisits}} | {{fact detection.ranges.minActivities.min}} à {{fact detection.ranges.minActivities.max}} | Les passages nécessaires avant qu'un tronçon soit une section. |
| {{label settings.sectionSameTrafficName}} | {{fact sections.divergenceShare}} | {{fact detection.ranges.divergenceThreshold.min}} à {{fact detection.ranges.divergenceThreshold.max}} | La part du trafic qu'une bifurcation doit porter pour couper une section. |

## Où un réglage cesse de compter

La détection ne distingue pas certaines valeurs. Une proximité sous {{fact detection.ranges.proximityThreshold.clamp.min}} m donne les mêmes sections que {{fact detection.ranges.proximityThreshold.clamp.min}} m, et au-dessus de {{fact detection.ranges.proximityThreshold.clamp.max}} m les mêmes que {{fact detection.ranges.proximityThreshold.clamp.max}} m. La sensibilité de coupure est la même sous {{fact detection.ranges.divergenceThreshold.clamp.min}} et au-dessus de {{fact detection.ranges.divergenceThreshold.clamp.max}}. Les curseurs s'arrêtent à ces points. Tu peux saisir une valeur hors de la plage du curseur, et l'appli te prévient que la détection ne la distingue pas.

## D'abord l'aperçu

L'écran des réglages peut prévisualiser un nouveau scan. Choisis un préréglage ou relâche un curseur, et l'aperçu compte combien de sections restent telles quelles, changent, apparaissent et disparaissent. Rien n'est écrit tant que tu ne gardes pas le résultat.

{{gallery preview-diff-strip after-rescan}}

Les distances qui décident si deux activités forment le même itinéraire ne sont pas des réglages. Elles sont dans les [constantes](../constants/).
