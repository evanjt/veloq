---
title: Forme physique, fatigue et fraîcheur
description: D'où viennent la forme physique, la fatigue, la fraîcheur et le rythme de progression, ce qu'une activité y ajoute, et comment la fraîcheur se lit.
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

La forme physique, la fatigue et la fraîcheur sont celles d'intervals.icu. Il les calcule à partir de la charge de chaque jour qu'il détient, et Veloq montre chaque jour tel qu'intervals.icu l'a servi. Veloq n'en calcule aucune sur le téléphone : une activité qu'intervals.icu ne détient pas n'ajoute rien, et une bibliothèque sans intervals.icu n'a ni forme physique, ni fatigue, ni fraîcheur.

## Deux moyennes mobiles

La forme physique comme la fatigue sont une moyenne de la charge quotidienne qui donne plus de poids aux jours récents qu'aux anciens. Chaque jour, la moyenne se rapproche de la charge du jour d'une part de l'écart :

```
average = average + (load − average) × weight
weight  = 1 − e^(−1 ÷ days)
```

La forme physique s'appuie sur une longue série de jours, donc elle bouge lentement. La fatigue s'appuie sur une série courte, donc elle bouge vite. Les jours sont ceux qu'intervals.icu détient pour chaque date, et {{label thresholds.title}} les montre. Sans eux, les valeurs par défaut s'appliquent : {{fact fitness.defaultDays.fitness}} jours pour la forme physique et {{fact fitness.defaultDays.fatigue}} pour la fatigue. Les jours ne se règlent pas dans Veloq.

La page d'une activité montre ce que cette seule activité a ajouté : sa charge multipliée par le poids ci-dessus, pour la forme physique et pour la fatigue à sa date. Une séance de renforcement ajoute à la fatigue et rien à la forme physique. Une activité sans charge venue d'intervals.icu n'affiche aucune part.

Le **rythme de progression** est la variation de la forme physique sur la dernière semaine, tel qu'intervals.icu le donne pour le jour.

{{walk fitness-chart}}

## La fraîcheur

La fraîcheur est la forme physique moins la fatigue, chacune arrondie d'abord, si bien que les trois nombres d'un jour tombent toujours juste. En pourcentage, c'est cette différence en part de la forme physique arrondie. Un jour dont la forme physique s'arrondit à zéro n'a pas de pourcentage.

| Fraîcheur                                                      | Zone                           |
| -------------------------------------------------------------- | ------------------------------ |
| Sous {{fact form.edges.highRisk}}                              | {{label formZones.highRisk}}   |
| De {{fact form.edges.highRisk}} à {{fact form.edges.optimal}}  | {{label formZones.optimal}}    |
| De {{fact form.edges.optimal}} à {{fact form.edges.greyZone}}  | {{label formZones.greyZone}}   |
| De {{fact form.edges.greyZone}} à {{fact form.edges.fresh}}    | {{label formZones.fresh}}      |
| {{fact form.edges.fresh}} et plus                              | {{label formZones.transition}} |

Les mêmes seuils valent que la fraîcheur se lise en nombre ou en pourcentage. Le choix **{{label settings.formDisplay}}** dans les réglages {{label settings.display}} décide lequel : **{{label settings.formDisplayAuto}}** suit ton profil intervals.icu, et lit un nombre quand il n'y en a pas.

## À qui sont les charges

Les charges derrière chaque jour sont celles d'intervals.icu. Une activité qu'il ne détient pas (un fichier, une activité Garmin, un enregistrement du téléphone) n'a pas de charge, et le graphique est le même avec ou sans elle. [À qui est le chiffre](../../whose-number-it-is/) détaille ce qu'une bibliothèque sans intervals.icu affiche quand même.

Quand deux sources rapportent le même jour, [Quel chiffre l'emporte](../../../sources/advanced/which-figure-wins/) dit laquelle le jour montre.
