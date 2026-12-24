---
title: À qui est le chiffre
description: Quand un chiffre est celui d'intervals.icu et quand Veloq l'a calculé sur ton téléphone, et ce que tu n'as pas sans intervals.icu.
sidebar:
  order: 3
translatedFrom: 4a477b00ba9f695121a535293cfe95cf668e8061
claims:
  - says: Veloq works out no load, intensity, normalised power, efficiency or decoupling for an activity, and clears any an earlier version worked out.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/fitness/fitness_series.rs#clear_worked_out_figures
  - says: Veloq counts an activity's time in zones only against the zones and threshold a source gave.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/fitness/ride_metrics.rs#settle_zone_times
  - says: A library with no intervals.icu has its curves worked out by Veloq on the phone.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/fitness/curves_local.rs
  - says: Fitness, fatigue and form are the days intervals.icu served, and Veloq adds nothing to them.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/wellness.rs#wellness_days
---

Les chiffres d'entraînement ne valent que par leur source, alors Veloq suit une seule règle, et elle explique l'essentiel de ce que tu vois dans l'onglet {{label navigation.fitness}}.

## La règle

La charge, l'intensité, la forme, la fatigue et la fraîcheur viennent d'intervals.icu, ou restent vides. Veloq ne les calcule pas sur le téléphone. Une activité qu'intervals.icu ne détient pas n'a pas de charge, et Veloq n'affiche aucun chiffre pour elle plutôt qu'un zéro.

{{walk tab-fitness}}

| Ta bibliothèque | Charge et intensité | Forme, fatigue et fraîcheur | Temps en zones | Courbes |
| --- | --- | --- | --- | --- |
| Seulement intervals.icu | celles d'intervals.icu | celles d'intervals.icu | celui d'intervals.icu | celles d'intervals.icu |
| intervals.icu et d'autres sources | celles d'intervals.icu là où il détient l'activité, aucune pour les autres | celles d'intervals.icu | celui d'intervals.icu là où il détient l'activité, celui de Veloq pour les autres | celles d'intervals.icu, avec les meilleurs efforts des autres activités superposés |
| Pas d'intervals.icu | aucune | aucune | celui de Veloq, par rapport aux zones que toi ou une source avez définies | celles de Veloq, sur le téléphone |

Si intervals.icu détient une activité, ses chiffres pour cette activité l'emportent toujours. Veloq ne le contredit jamais.

Veloq ne compte lui-même le temps dans chaque zone que là où une source a donné les zones et, pour la puissance, la FTP. Sans elles, une activité n'affiche aucun temps de zone.

## Ce que tu n'as pas sans intervals.icu

Veloq ne calcule pas tout ce que calcule intervals.icu. Sans intervals.icu dans ta bibliothèque, ceci manque, et l'appli le laisse de côté plutôt que de deviner :

- la charge, l'intensité, la puissance normalisée, l'efficacité et le découplage d'une activité
- la forme, la fatigue, la fraîcheur et la progression de charge
- la courbe d'allure ajustée à la pente, et le canal ajusté à la pente d'une course
- l'équilibre W', le TRIMP, la contrainte, la récupération de fréquence cardiaque et la météo
- tous les modèles de puissance, puissance critique et W′ compris
- un score de sommeil d'Apple Health ou de Health Connect, puisqu'aucun n'en donne
- les courbatures, la fatigue, le stress, l'humeur et la motivation

Rien de tout cela ne t'empêche d'utiliser l'onglet. Les totaux, le calendrier, les courbes, les meilleurs efforts et le bien-être sont toujours là.

## Là où ça devient technique

[Comment le temps en zones est compté](../advanced/how-a-ride-is-scored/) et [Quel chiffre l'emporte](../../sources/advanced/which-figure-wins/) donnent le calcul et l'ordre des sources.
