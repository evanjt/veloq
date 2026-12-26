---
title: Kondition, træthed og form
description: Hvor kondition, træthed, form og stigningstakt kommer fra, hvad én aktivitet lægger til dem, og hvordan formen læses.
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

Kondition, træthed og form er intervals.icu's. Den regner dem ud ud fra belastningen på hver dag, den har, og Veloq viser hver dag, som intervals.icu leverede den. Veloq regner ingen af dem ud på telefonen, så en aktivitet, intervals.icu ikke har, lægger intet til, og et bibliotek uden intervals.icu har slet ingen kondition, træthed eller form.

## To glidende gennemsnit

Både kondition og træthed er et gennemsnit af daglig belastning, der giver de seneste dage mere at skulle have sagt end de gamle. Hver dag flytter gennemsnittet sig mod dagens belastning med en andel af afstanden:

```
average = average + (load − average) × weight
weight  = 1 − e^(−1 ÷ days)
```

Kondition bruger en lang række dage, så den bevæger sig langsomt. Træthed bruger en kort række, så den bevæger sig hurtigt. Dagene er dem, intervals.icu har for hver dato, og {{label thresholds.title}} viser dem. Hvis der ingen er, gælder standarderne: {{fact fitness.defaultDays.fitness}} dage for kondition og {{fact fitness.defaultDays.fatigue}} for træthed. Dagene indstilles ikke i Veloq.

En aktivitets side viser, hvad netop den aktivitet lagde til: dens belastning gange vægten ovenfor, for kondition og for træthed på dens dato. Et styrkepas lægger til trætheden og intet til konditionen. En aktivitet uden belastning fra intervals.icu viser ingen andel.

**Stigningstakt** er, hvor meget konditionen ændrede sig over den seneste uge, som intervals.icu angiver den for dagen.

{{walk fitness-chart}}

## Form

Form er kondition minus træthed, hver afrundet først, så de tre tal på en dag altid går op. Som procent er det den forskel som andel af den afrundede kondition. En dag, hvis kondition afrundes til nul, har ingen procent.

| Form                                                           | Zone                           |
| -------------------------------------------------------------- | ------------------------------ |
| Under {{fact form.edges.highRisk}}                             | {{label formZones.highRisk}}   |
| {{fact form.edges.highRisk}} op til {{fact form.edges.optimal}} | {{label formZones.optimal}}    |
| {{fact form.edges.optimal}} op til {{fact form.edges.greyZone}} | {{label formZones.greyZone}}   |
| {{fact form.edges.greyZone}} op til {{fact form.edges.fresh}}   | {{label formZones.fresh}}      |
| {{fact form.edges.fresh}} og opefter                            | {{label formZones.transition}} |

De samme kanter gælder, uanset om formen læses som et tal eller som en procent. Valget **{{label settings.formDisplay}}** i indstillingerne for {{label settings.display}} bestemmer hvilket: **{{label settings.formDisplayAuto}}** følger din intervals.icu-profil og læses som et tal, når der ingen er.

## Hvis belastninger

Belastningerne bag hver dag er intervals.icu's. En aktivitet, den ikke har (en fil, en Garmin-aktivitet, en optagelse fra telefonen), har ingen belastning, og diagrammet er det samme med eller uden den. [Hvis tal det er](../../whose-number-it-is/) fortæller, hvad et bibliotek uden intervals.icu stadig viser.

Når to kilder melder om den samme dag, siger [Hvilket tal vinder](../../../sources/advanced/which-figure-wins/), hvilken én dagen viser.
