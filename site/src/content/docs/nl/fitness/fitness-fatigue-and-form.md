---
title: Fitness, vermoeidheid en vorm lezen
description: Wat de drie lijnen op de fitnessgrafiek betekenen, hoe je de vormzones leest en wat de kalender en de weekkaart toevoegen.
sidebar:
  order: 4
translatedFrom: 9947ec04f6eb243dad02803acbd0443e3a782851
claims:
  - says: Fitness, fatigue and form are the days intervals.icu served, and Veloq adds nothing to them.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/wellness.rs#wellness_days
  - says: A library without intervals.icu holds no fitness, fatigue or form, and an earlier version's are cleared.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/fitness/fitness_series.rs#clear_worked_out_figures
  - says: The days default to 42 for fitness and 7 for fatigue.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/screens/zones.rs#DEFAULT_FITNESS_DAYS
  - says: Form is rounded fitness minus rounded fatigue, and the same four edges place absolute and percentage form in a zone.
    proof: modules/veloqrs/rust/veloqrs/src/form.rs#FORM_ZONE_BOUNDS
  - says: The Form setting follows the intervals.icu profile on Auto, and reads absolute when the library has no profile.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/wellness.rs#reads_form_as_percent
  - says: A day picked on the grid under the period opens its activity, or a picker when it holds several.
    proof: src/app/sheets/day-activities.tsx
---

De grafiek {{label fitnessScreen.fitnessAndFatigue}} is het eerste op de pagina {{label fitnessScreen.places.fitness}}, en dat waarvoor de meeste mensen Veloq openen.

{{walk tab-fitness}}

## De drie cijfers

- **Fitness** is je trainingsbelasting gemiddeld over een lange periode, {{fact fitness.defaultDays.fitness}} dagen tenzij intervals.icu anders zegt. Hij stijgt langzaam en daalt langzaam. Het is wat je hebt opgebouwd.
- **Vermoeidheid** is dezelfde belasting gemiddeld over een korte periode, {{fact fitness.defaultDays.fatigue}} dagen. Hij springt omhoog na een zware week en zakt na rust. Het is wat je met je meedraagt.
- **Vorm** is fitness min vermoeidheid. Positief betekent dat je minder meedraagt dan je hebt opgebouwd. Negatief betekent dat je erin snijdt.

Alle drie zijn van intervals.icu, daar uitgerekend uit de belastingen die het heeft. Veloq toont ze zoals ze zijn en voegt niets toe, dus een activiteit die intervals.icu niet heeft verandert er niets aan. Een bibliotheek zonder intervals.icu heeft geen fitnessgrafiek.

## De zones

De vormgrafiek onder de lijnen is ingekleurd in zones:

- **{{label formZones.highRisk}}**, sterk negatief: veel vermoeidheid voor de fitness erachter.
- **{{label formZones.optimal}}**: het bereik waarin meestal zwaar wordt getraind.
- **{{label formZones.greyZone}}**, rond nul: niet moe en niet fris.
- **{{label formZones.fresh}}**: uitgerust, klaar om te racen.
- **{{label formZones.transition}}**: zo uitgerust dat je waarschijnlijk fitness bent kwijtgeraakt.

De exacte grenzen en de rekensom staan in [fitness, vermoeidheid en vorm](../advanced/fitness-fatigue-and-form/). Het zijn richtlijnen, geen regels. Genoeg mensen voelen zich prima op de rand van een zone en slecht midden in een zone.

**{{label settings.formDisplay}}** in de instellingen van {{label settings.display}} kiest of vorm als getal of als percentage van fitness wordt gelezen. **{{label settings.formDisplayAuto}}** volgt je intervals.icu-profiel, en leest als getal als je er geen hebt.

## Een dag lezen

Sleep langs de grafiek om elke dag te lezen. Het kleine raster onder de periode is je laatste jaar, één vierkantje per dag, en de gekleurde vierkantjes zijn de periode die je koos. Druk of sleep erop en de datum, activiteiten en bewegingstijd van de dag nemen de plaats van de periode in. Tik op die regel en de dag opent. Deed je die dag meer dan één ding, dan kies je welk. Het kruisje brengt de periode terug.

**{{label fitnessScreen.rampRate}}** is hoeveel je fitness de afgelopen week veranderde, zoals intervals.icu hem geeft. Een steile stijging is hoe mensen geblesseerd raken, dus let erop na een blok zware weken.

Tik op **{{label fitnessScreen.understandingMetrics}}** voor de dagen die gelden en waar de cijfers vandaan komen. [Van wie het cijfer is](../whose-number-it-is/) legt uit waarom dat telt.

## De pagina Kalender

**{{label fitnessScreen.places.calendar}}** geeft je een andere kijk op dezelfde weken:

- De **weekkaart** vergelijkt deze week, maand of langer met dezelfde periode ervoor: activiteiten, tijd, afstand en belasting. Hij toont geen pijl tenzij beide periodes helemaal op je telefoon staan.
- De **activiteitenkalender** is tot een jaar aan dagen, gekleurd naar totale bewegingstijd. Raak aan en sleep om fitness, vermoeidheid, vorm, slaap en gewicht van een dag te lezen.
- De **jaarvergelijking** zet dit jaar tegenover vorig jaar, maand voor maand.

Zegt een bericht dat een deel van het bereik nog niet is gedownload, tik er dan op en het geschiedenisblad laat je de rest ophalen.
