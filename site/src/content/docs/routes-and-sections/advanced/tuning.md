---
title: Tuning
description: The five detection settings, what each one does and the presets.
sidebar:
  order: 4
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

Open **{{label settings.routesAndSections}}**. Five values steer detection, and three presets set all of them at once: **{{label settings.sectionPresetDefault}}**, **{{label settings.sectionPresetRelaxed}}** and **{{label settings.sectionPresetStrict}}**.

| Setting | Default | Slider range | What it does |
|---|---|---|---|
| {{label settings.sectionProximityName}} | {{fact sections.proximityMetres}} m | 100 to 300 m | How near two tracks must be to count as the same road. |
| {{label settings.sectionMinLengthName}} | {{fact sections.minLengthMetres}} m | 50 to 2000 m | The shortest stretch that can be a section. |
| {{label settings.sectionMaxLengthName}} | 200,000 m | 2000 to 200,000 m | The longest, so a section never becomes a whole route. |
| {{label settings.sectionMinActivitiesName}} | {{fact sections.minVisits}} | 2 to 10 | Visits needed before a stretch is a section. |
| {{label settings.sectionSameTrafficName}} | 0.15 | 0.05 to 0.5 | The share of traffic a fork must carry to split a section. |

## Where a setting stops mattering

The detector cannot tell some values apart. Proximity below 100 m gives the same sections as 100 m, and above 300 m the same as 300 m. Split sensitivity is the same below 0.05 and above 0.5. The sliders stop at those points. You can type a value outside the slider's range, and the app warns you that the detector does not distinguish it.

## Preview first

The settings screen can preview a rescan, and says how many sections there were before and how many there would be after.

The distances that decide whether two rides are the same route are not settings. They are in [constants](/routes-and-sections/advanced/constants/).
