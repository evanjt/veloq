---
title: "Strojenie"
description: "Pięć ustawień wykrywania, co robi każde z nich i gotowe zestawy."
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

Otwórz **{{label settings.routesAndSections}}**. Wykrywaniem steruje pięć wartości, a trzy gotowe zestawy ustawiają je wszystkie naraz: **{{label settings.sectionPresetDefault}}**, **{{label settings.sectionPresetRelaxed}}** i **{{label settings.sectionPresetStrict}}**.

{{walk detection-preview}}

| Ustawienie | Domyślnie | Zakres suwaka | Co robi |
|---|---|---|---|
| {{label settings.sectionProximityName}} | {{fact sections.proximityMetres}} m | {{fact detection.ranges.proximityThreshold.min}} do {{fact detection.ranges.proximityThreshold.max}} m | Jak blisko siebie muszą być dwa ślady, żeby liczyły się jako ta sama droga. |
| {{label settings.sectionMinLengthName}} | {{fact sections.minLengthMetres}} m | {{fact detection.ranges.minSectionLength.min}} do {{fact detection.ranges.minSectionLength.max}} m | Najkrótszy pas, który może być odcinkiem. |
| {{label settings.sectionMaxLengthName}} | {{fact sections.maxLengthMetres}} m | {{fact detection.ranges.maxSectionLength.min}} do {{fact detection.ranges.maxSectionLength.max}} m | Najdłuższy, żeby odcinek nigdy nie urósł do całej trasy. |
| {{label settings.sectionMinActivitiesName}} | {{fact sections.minVisits}} | {{fact detection.ranges.minActivities.min}} do {{fact detection.ranges.minActivities.max}} | Przejazdy potrzebne, zanim pas stanie się odcinkiem. |
| {{label settings.sectionSameTrafficName}} | {{fact sections.divergenceShare}} | {{fact detection.ranges.divergenceThreshold.min}} do {{fact detection.ranges.divergenceThreshold.max}} | Udział ruchu, który musi nieść rozwidlenie, żeby podzielić odcinek. |

## Gdzie ustawienie przestaje mieć znaczenie

Detektor nie odróżnia niektórych wartości. Bliskość poniżej {{fact detection.ranges.proximityThreshold.clamp.min}} m daje te same odcinki co {{fact detection.ranges.proximityThreshold.clamp.min}} m, a powyżej {{fact detection.ranges.proximityThreshold.clamp.max}} m te same co {{fact detection.ranges.proximityThreshold.clamp.max}} m. Czułość podziału jest taka sama poniżej {{fact detection.ranges.divergenceThreshold.clamp.min}} i powyżej {{fact detection.ranges.divergenceThreshold.clamp.max}}. Suwaki zatrzymują się w tych punktach. Możesz wpisać wartość spoza zakresu suwaka, a aplikacja ostrzeże cię, że detektor jej nie rozróżnia.

## Najpierw podgląd

Ekran ustawień potrafi pokazać podgląd ponownego skanu. Wybierz zestaw albo puść suwak, a podgląd policzy, ile odcinków zostaje bez zmian, ile się zmienia, ile przybywa i ile znika. Nic nie jest zapisywane, dopóki nie zachowasz wyniku.

{{gallery preview-diff-strip after-rescan}}

Odległości, które rozstrzygają, czy para aktywności to ta sama trasa, nie są ustawieniami. Są w [stałych](../constants/).
