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

{{walk detection-preview}}

| Setting | Default | Slider range | What it does |
|---|---|---|---|
| {{label settings.sectionProximityName}} | {{fact sections.proximityMetres}} m | {{fact detection.ranges.proximityThreshold.min}} to {{fact detection.ranges.proximityThreshold.max}} m | How near two tracks must be to count as the same road. |
| {{label settings.sectionMinLengthName}} | {{fact sections.minLengthMetres}} m | {{fact detection.ranges.minSectionLength.min}} to {{fact detection.ranges.minSectionLength.max}} m | The shortest stretch that can be a section. |
| {{label settings.sectionMaxLengthName}} | {{fact sections.maxLengthMetres}} m | {{fact detection.ranges.maxSectionLength.min}} to {{fact detection.ranges.maxSectionLength.max}} m | The longest, so a section never becomes a whole route. |
| {{label settings.sectionMinActivitiesName}} | {{fact sections.minVisits}} | {{fact detection.ranges.minActivities.min}} to {{fact detection.ranges.minActivities.max}} | Visits needed before a stretch is a section. |
| {{label settings.sectionSameTrafficName}} | {{fact sections.divergenceShare}} | {{fact detection.ranges.divergenceThreshold.min}} to {{fact detection.ranges.divergenceThreshold.max}} | The share of traffic a fork must carry to split a section. |

## Where a setting stops mattering

The detector cannot tell some values apart. Proximity below {{fact detection.ranges.proximityThreshold.clamp.min}} m gives the same sections as {{fact detection.ranges.proximityThreshold.clamp.min}} m, and above {{fact detection.ranges.proximityThreshold.clamp.max}} m the same as {{fact detection.ranges.proximityThreshold.clamp.max}} m. Split sensitivity is the same below {{fact detection.ranges.divergenceThreshold.clamp.min}} and above {{fact detection.ranges.divergenceThreshold.clamp.max}}. The sliders stop at those points. You can type a value outside the slider's range, and the app warns you that the detector does not distinguish it.

## Preview first

The settings screen can preview a rescan. Pick a preset or let go of a slider, and the preview counts how many sections stay as they are, change, appear and disappear. Nothing is written until you keep the result.

{{gallery preview-diff-strip after-rescan}}

The distances that decide whether a pair of activities is the same route are not settings. They are in [constants](../constants/).
