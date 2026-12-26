---
title: Fitness, vermoeidheid en vorm
description: Waar fitness, vermoeidheid, vorm en opbouwsnelheid vandaan komen, wat één activiteit eraan toevoegt en hoe je vorm leest.
sidebar:
  order: 2
translatedFrom: cf86dde65d743c6aac9dc800eebb7487518f8198
claims:
  - says: Fitness, fatigue and form are the days intervals.icu served, and Veloq adds nothing to them.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/wellness.rs#wellness_days
  - says: A library without intervals.icu holds no fitness, fatigue or form, and an earlier version's are cleared.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/fitness/fitness_series.rs#clear_worked_out_figures
  - says: What one activity adds to fitness and fatigue is its load times one minus the exponential of minus one over the days, and a strength session adds nothing to fitness.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/screens/zones.rs#activity_load_impact
  - says: The days default to 42 for fitness and 7 for fatigue.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/screens/zones.rs#DEFAULT_FITNESS_DAYS
  - says: Form is rounded fitness minus rounded fatigue, or that as a share of rounded fitness, and has no figure when fitness rounds to nothing.
    proof: modules/veloqrs/rust/veloqrs/src/form.rs#form_in_unit
  - says: The same four edges place absolute form and percentage form in a zone.
    proof: modules/veloqrs/rust/veloqrs/src/form.rs#FORM_ZONE_BOUNDS
  - says: The Form setting follows the intervals.icu profile on Auto, and reads absolute when the library has no profile.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/wellness.rs#reads_form_as_percent
---

Fitness, vermoeidheid en vorm zijn van intervals.icu. Die rekent ze uit met de belasting van elke dag die het heeft, en Veloq toont elke dag zoals intervals.icu hem leverde. Veloq rekent er niets van uit op de telefoon. Een activiteit die intervals.icu niet heeft, voegt dus niets toe, en een bibliotheek zonder intervals.icu heeft helemaal geen fitness, vermoeidheid of vorm.

## Twee voortschrijdende gemiddelden

Fitness en vermoeidheid zijn allebei een gemiddelde van de dagelijkse belasting, waarin recente dagen zwaarder wegen dan oude. Elke dag schuift het gemiddelde richting de belasting van die dag, met een deel van het verschil:

```
average = average + (load − average) × weight
weight  = 1 − e^(−1 ÷ days)
```

Fitness gebruikt een lange reeks dagen, dus het beweegt langzaam. Vermoeidheid gebruikt een korte reeks, dus het beweegt snel. De dagen zijn die welke intervals.icu per datum heeft, en {{label thresholds.title}} toont ze. Zonder die dagen gelden de standaardwaarden: {{fact fitness.defaultDays.fitness}} dagen voor fitness en {{fact fitness.defaultDays.fatigue}} voor vermoeidheid. De dagen stel je niet in Veloq in.

De pagina van een activiteit toont wat die ene activiteit toevoegde: de belasting maal de weging hierboven, voor fitness en voor vermoeidheid op de datum ervan. Een krachtsessie voegt toe aan vermoeidheid en niets aan fitness. Een activiteit zonder belasting van intervals.icu toont geen aandeel.

**Opbouwsnelheid** is hoeveel de fitness de afgelopen week veranderde, zoals intervals.icu hem voor die dag geeft.

{{walk fitness-chart}}

## Vorm

Vorm is fitness min vermoeidheid, elk eerst afgerond, zodat de drie getallen van een dag altijd kloppen. Als percentage is het dat verschil als deel van de afgeronde fitness. Een dag waarvan de fitness op niets afrondt, heeft geen percentage.

| Vorm                                                           | Zone                           |
| -------------------------------------------------------------- | ------------------------------ |
| Onder {{fact form.edges.highRisk}}                             | {{label formZones.highRisk}}   |
| {{fact form.edges.highRisk}} tot {{fact form.edges.optimal}}   | {{label formZones.optimal}}    |
| {{fact form.edges.optimal}} tot {{fact form.edges.greyZone}}   | {{label formZones.greyZone}}   |
| {{fact form.edges.greyZone}} tot {{fact form.edges.fresh}}     | {{label formZones.fresh}}      |
| {{fact form.edges.fresh}} en hoger                             | {{label formZones.transition}} |

Dezelfde grenzen gelden of vorm nu als getal of als percentage wordt getoond. De keuze **{{label settings.formDisplay}}** in de instellingen van {{label settings.display}} bepaalt welke: **{{label settings.formDisplayAuto}}** volgt je intervals.icu-profiel en toont een getal als er geen profiel is.

## Van wie de belasting is

De belasting achter elke dag is van intervals.icu. Een activiteit die het niet heeft (een bestand, een Garmin-activiteit, een opname van de telefoon) heeft geen belasting, en de grafiek is hetzelfde met of zonder die activiteit. [Van wie het cijfer is](../../whose-number-it-is/) zegt wat een bibliotheek zonder intervals.icu nog wel toont.

Melden twee bronnen dezelfde dag, dan zegt [Welk cijfer wint](../../../sources/advanced/which-figure-wins/) welke de dag toont.
