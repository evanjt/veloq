---
title: Slaap en welzijn
description: Waar je HRV, rusthartslag, slaap, gewicht, stappen en Garmin-cijfers vandaan komen, hoe de trendlijnen worden afgevlakt en hoe je een bron kiest.
sidebar:
  order: 5
translatedFrom: a5a39684936f3d5857434f4f8e4d22ab82a533f0
claims:
  - says: The wellness card charts five measures, HRV, resting heart rate, sleep, sleep score and weight.
    proof: src/features/wellness/components/WellnessTrendsChart.tsx
  - says: The card also draws steps, VO2max, body fat, Body Battery, Garmin stress, respiration and pulse ox, each only when a day holds it.
    proof: src/features/wellness/components/WellnessTrendsChart.tsx#EXTRA_FIGURES
  - says: A day selected on the activity calendar lists the same extra figures after the logged values.
    proof: src/features/fitness/lib/calendarDayReadout.ts#LOGGED_ORDER
  - says: The card is absent when no source gives wellness.
    proof: src/features/wellness/hooks/useHasWellnessSource.ts
  - says: The wellness order screen offers each connector Up and Down, and a way to take wellness from one only.
    proof: src/features/settings/components/WellnessConnectorOrder.tsx
  - says: Each wellness figure is taken from the first source in the order that has it.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/wellness_resolve.rs#resolve_day
  - says: HRV measured by different methods is labelled and never mixed in one trend.
    proof: src/features/wellness/lib/wellnessSourceCopy.ts
  - says: Smoothing offers Auto and a choice of window, and Auto widens with the range.
    proof: src/shared/math/smoothing.ts
---

Onder de fitnessgrafiek staat een kaart over hoe het met je lichaam gaat: **{{label metrics.hrv}}**, **{{label wellness.restingHR}}**, **{{label wellness.sleep}}**, **{{label wellness.sleepScore}}** en **{{label wellness.weight}}**.

{{walk fitness-wellness}}

Geeft niets Veloq welzijnsgegevens, dan staat de kaart er helemaal niet. Kies een bereik en elke rij toont het laagste, hoogste en gemiddelde ervan. Sleep om een dag te lezen.

## Waar elk cijfer vandaan komt

Vier dingen kunnen welzijn leveren: intervals.icu, een Garmin-verbinding, Health Connect op Android en Apple Health op iPhone en iPad. Voor elke dag neemt Veloq elk cijfer uit de **eerste bron in jouw volgorde die dat cijfer heeft**. HRV kan op dezelfde dag van Garmin komen terwijl het gewicht van intervals.icu komt. Gewicht leest ook de activiteitenbestanden die je hebt geïmporteerd, na de vier bronnen.

Standaard is de volgorde intervals.icu, Garmin, Health Connect, Apple Health. Met twee of meer koppelingen aan verschijnt op het accountscherm een bediening **{{label sources.wellnessOrder.title}}**. Verplaats een koppeling omhoog of omlaag, of stel **{{label sources.wellnessOrder.useFrom}}** in op één koppeling.

Wat elk kan geven:

- **Garmin** (heeft je Garmin-sleutel nodig): rusthartslag, HRV als gemiddelde van afgelopen nacht, slaap, slaapscore, gewicht, lichaamsvet, VO2max en stappen. Garmin geeft alleen zelf ook Body Battery, zijn eigen stress, ademhaling en pulsoximetrie.
- **Health Connect** (Android): rusthartslag, HRV, slaap en gewicht.
- **Apple Health** (iPhone en iPad): rusthartslag, HRV, slaap, gewicht en stappen.
- **intervals.icu** is de enige bron van spierpijn, vermoeidheid, stress, stemming en motivatie.

## Stappen en de cijfers van Garmin

Onder de vijf maten voegt de kaart een rij toe voor elk van deze die je dagen bevatten: **{{label wellness.steps}}**, **{{label wellness.vo2max}}**, **{{label wellness.bodyFat}}**, **{{label wellness.bodyBattery}}**, **{{label wellness.garminStress}}**, **{{label wellness.respiration}}** en **{{label wellness.pulseOx}}**. Een rij zonder cijfer in het bereik wordt weggelaten. Sleep naar een dag en de kaart noemt waar de stappen en VO2max van die dag vandaan kwamen, en zegt welke cijfers van Garmin zijn.

**{{label wellness.garminStress}}** is wat het horloge mat. Het is niet de stressscore die je zelf logt op intervals.icu, en de twee delen nooit een rij. Dezelfde cijfers verschijnen als je een dag selecteert op de activiteitenkalender.

## HRV is niet één getal

Garmin, Apple Health en de rest meten HRV op verschillende manieren. Veloq benoemt elk ("HRV, gemiddelde van de nacht", "HRV volgens SDNN"). Verandert een bron halverwege van methode, dan blijft elke meting getekend, maar de lijn breekt waar de methode verandert, en afvlakken reikt nooit over de breuk. Het bereik en gemiddelde naast de rij gelden voor de methode van de getoonde dag.

## Afvlakken

Dagelijkse metingen zijn ruisig. Tik op de afvlakchip om **{{label wellness.smoothingNone}}**, een venster van 3 tot 28 dagen of **{{label wellness.smoothingAuto}}** te kiezen. Auto vlakt een week lang niet af en wordt breder naarmate het bereik dat wordt. De lijn is afgevlakt, maar als je naar een dag sleept is de meting die van die dag zelf.

## Pijlen op de samenvatting

Op de samenvattingskaart en de widget vergelijkt een pijl vandaag met de dichtstbijzijnde meting een dag terug (een week voor gewicht). Er zijn eerdere metingen voor nodig om mee te vergelijken, en hij negeert veranderingen die te klein zijn om iets te betekenen: 2 ms HRV, 1 slag per minuut rusthartslag, 0,3 kg gewicht. Gewicht, vermoeidheid en vorm lezen nooit als beter of slechter.
