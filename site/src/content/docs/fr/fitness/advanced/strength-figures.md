---
title: Chiffres de musculation
description: Comment les séries pondérées, le schéma du corps, l'équilibre, la progression et le 1RM estimé sont calculés.
sidebar:
  order: 6
translatedFrom: 3c5fd0b9a658dd4550d9bdad8a9675abc6bcd713
claims:
  - says: Sets come from the file of a strength activity, or from a session recorded in Veloq, and only active sets count.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/strength/mod.rs
  - says: There are fifteen muscle groups.
    proof: modules/veloqrs/rust/veloqrs/src/strength/muscles.rs#MUSCLES
  - says: A set counts one for each primary muscle and half for each secondary muscle.
    proof: modules/veloqrs/rust/veloqrs/src/strength/aggregate.rs
  - says: A set's volume is its weight times its repetitions, and a set with no repetitions has none.
    proof: modules/veloqrs/rust/veloqrs/src/strength/volume.rs#set_volume_kg
  - says: The diagram has five shades, and each shade's ceiling is a round step.
    proof: modules/veloqrs/rust/veloqrs/src/strength/aggregate.rs#diagram_shade_ceilings
  - says: Progression sets the average of the last two weeks against the average of the first two, and moves at a share of change.
    proof: modules/veloqrs/rust/veloqrs/src/strength/aggregate.rs#progressions_for
  - says: Balance compares quadriceps with hamstrings, chest with upper back, and biceps with triceps, larger side over smaller.
    proof: modules/veloqrs/rust/veloqrs/src/strength/aggregate.rs#BALANCE_PAIRS
  - says: A pair with too few weighted sets in total is not judged, and the total of both sides is what counts.
    proof: modules/veloqrs/rust/veloqrs/src/strength/aggregate.rs#MIN_BALANCE_SIGNAL
  - says: A balance is called out at one ratio and imbalanced at a larger one.
    proof: modules/veloqrs/rust/veloqrs/src/strength/aggregate.rs#WATCH_RATIO
  - says: Estimated one-rep max is weight times one plus repetitions over thirty, for sets of one to ten repetitions only.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/screens/strength.rs#estimated_one_rep_max
  - says: A set can be reassigned to another exercise, and reverted.
    proof: src/features/strength/hooks/useCorrectExercise.ts
---

L'onglet Musculation d'Insights compte des séries. Cette page dit ce que vaut une série, et comment chaque chiffre de l'onglet s'en construit.

La musculation est un onglet d'Insights, **{{label insights.strength}}**. Il apparaît dès que ta bibliothèque contient des séries de musculation, ou connaît des activités de musculation dont les fichiers n'ont pas encore été reçus.

{{walk insights-strength}}

## D'où viennent les séries

Le fichier d'une activité de musculation liste ses séries. Une séance enregistrée dans Veloq les liste aussi. Seules les séries actives comptent : les repos, les échauffements et les retours au calme, non.

## Les séries pondérées

Une série est créditée à chaque muscle que son exercice travaille. Un muscle que l'exercice travaille en premier compte un, et un muscle travaillé en second compte un demi. Cette somme est les **séries pondérées** du muscle, et c'est l'unité dans laquelle l'onglet parle le plus.

Le **volume** d'une série est sa charge multipliée par ses répétitions. Une série sans répétitions, comme un gainage ou un portage, n'a pas de volume.

## Le schéma du corps

Le schéma nuance {{fact strength.diagramShades}} niveaux sur les 15 groupes musculaires, de face et de dos. Le haut de chaque nuance est un chiffre rond (1, 2, 2,5 ou 5 fois une puissance de dix), choisi pour que le muscle le plus sollicité tombe dans la nuance la plus haute. Touche un muscle, ou maintiens et fais glisser ton doigt sur le schéma, pour le lire.

Quels muscles un exercice travaille, c'est la table propre à Veloq, par catégorie d'exercice, avec une entrée pour chaque exercice nommé qui diffère de sa catégorie.

## L'équilibre

**{{label insights.strengthBalance.volumeSplit}}** compare les séries pondérées sur trois paires de muscles opposés : quadriceps et ischio-jambiers, pectoraux et haut du dos, biceps et triceps. Pour chaque paire, le côté le plus grand est divisé par le plus petit :

| Rapport                                                              | Se lit comme                                |
| -------------------------------------------------------------------- | ------------------------------------------- |
| Sous {{fact strength.watchRatio}}                                    | Équilibré                                   |
| De {{fact strength.watchRatio}} à {{fact strength.imbalancedRatio}}  | À surveiller                                |
| {{fact strength.imbalancedRatio}} ou plus                            | Déséquilibré                                |
| Un côté n'en a aucune                                                | {{label insights.strengthBalance.oneSided}} |

Une paire avec moins de {{fact strength.minBalanceSets}} séries pondérées sur les deux côtés réunis est écartée, quel que soit son rapport : deux séries contre une, c'est le même rapport que vingt contre dix, et cela dit bien moins. Aucun côté n'est déclaré le meilleur.

## La progression

La progression compare la moyenne des séries pondérées des deux dernières semaines à celle des deux premières semaines de la période qu'elle regarde. Une variation de {{fact insights.volumeChangePercent}} pour cent ou plus est dite en hausse ou en baisse, et toute variation plus petite stable. Un muscle sans rien les deux premières semaines et avec quelque chose depuis se lit en hausse.

## Le 1RM estimé

Pour une série de une à dix répétitions, l'estimation est charge × (1 + répétitions ÷ 30). Une série hors de cette plage n'en donne pas. Touche un exercice pour voir sa meilleure série, son meilleur volume, son 1RM estimé au fil du temps et chaque séance.

## Corriger un exercice

Une montre peut nommer une série de travers. Sur les exercices d'une activité, tu peux sélectionner des séries, choisir l'exercice qu'elles étaient, et **{{label strength.revertCorrection}}** les remet en place. L'onglet compte alors les séries corrigées.
