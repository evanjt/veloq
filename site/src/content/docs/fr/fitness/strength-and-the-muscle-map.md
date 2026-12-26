---
title: Musculation et carte musculaire
description: Ce que montre l'onglet Musculation, comment lire la carte musculaire, l'équilibre et la progression, et comment corriger une série que la montre a mal reconnue.
sidebar:
  order: 9
translatedFrom: 3b6cde607c75ae6edf3e58c9d57ccf6c6d7136c1
claims:
  - says: Sets come from the file of a strength activity, or from a session recorded in Veloq, and only active sets count.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/strength/mod.rs
  - says: There are fifteen muscle groups.
    proof: modules/veloqrs/rust/veloqrs/src/strength/muscles.rs#MUSCLES
  - says: A set counts one for each primary muscle and half for each secondary muscle.
    proof: modules/veloqrs/rust/veloqrs/src/strength/aggregate.rs
  - says: Balance compares quadriceps with hamstrings, chest with upper back, and biceps with triceps.
    proof: modules/veloqrs/rust/veloqrs/src/strength/aggregate.rs#BALANCE_PAIRS
  - says: A pair with too few weighted sets in total is not judged.
    proof: modules/veloqrs/rust/veloqrs/src/strength/aggregate.rs#MIN_BALANCE_SIGNAL
  - says: Estimated one-rep max is for sets of one to ten repetitions only.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/screens/strength.rs#estimated_one_rep_max
  - says: A set can be reassigned to another exercise, and reverted.
    proof: src/features/strength/hooks/useCorrectExercise.ts
  - says: Equipment holds bars, plates and fixed weights, and is shared and imported as a file.
    proof: src/app/strength-equipment.tsx
---

Sous **{{label insights.title}}**, l'onglet **{{label insights.strength}}** transforme tes séries en une image de là où va le travail. Il apparaît dès que ta bibliothèque contient des séances de musculation.

{{walk insights-strength}}

Choisis une période, d'une semaine à six mois. Les séries viennent du fichier d'une activité de musculation (une montre, par exemple), ou d'une séance que tu as enregistrée dans Veloq. Seules les séries de travail comptent. Les repos, échauffements et retours au calme, non.

## La carte musculaire

Un corps, de face et de dos, nuancé selon le travail de chacun des 15 groupes musculaires. Plus la teinte est foncée, plus il y en a. Les teintes sont relatives à ton muscle le plus sollicité de la période : la carte montre où est allé le travail, pas s'il était suffisant.

Touche un muscle, ou maintiens et fais glisser sur la carte, pour le lire et voir quels exercices le sollicitent.

Les muscles qu'un exercice travaille viennent de la table propre à Veloq, par type d'exercice. Un squat arrière, par exemple, est compté comme un exercice de quadriceps. C'est un repère, pas un scanner. Le corps dessiné suit le sexe de ton profil.

## Séries pondérées

Une série compte en entier pour le muscle principal qu'elle travaille, et pour moitié pour chaque muscle auxiliaire. Un développé couché est une série de pectoraux et une demi-série chacun pour les triceps et les épaules. Les répétitions et le volume sont divisés par deux de la même façon, si bien qu'un mouvement ne compte jamais deux fois.

## Équilibre

**{{label insights.strengthBalance.volumeSplit}}** oppose les deux côtés d'une paire : quadriceps contre ischio-jambiers, pectoraux contre haut du dos, biceps contre triceps. Il te dit à quel point le volume est déséquilibré : proche, à surveiller, très écarté, ou **{{label insights.strengthBalance.oneSided}}**. Il ne dit jamais qu'un côté est meilleur. Si une paire n'a presque aucune série entre ses deux côtés, elle est laissée de côté plutôt que jugée sur du bruit.

## Progression

Quelle que soit la période choisie, la progression regarde les quatre dernières semaines. Elle compare la moyenne des deux semaines les plus récentes à celle des deux précédentes. Un écart de 15 pour cent ou plus s'affiche en hausse ou en baisse.

## Un exercice

Touche un exercice pour voir ta meilleure série, ton maximum estimé sur une répétition, ton meilleur volume, ce maximum au fil du temps, et chaque séance. Le maximum sur une répétition est une estimation à partir de séries de une à dix répétitions : une série de vingt ne l'alimente donc pas.

## Quand la montre s'est trompée

Ouvre l'activité, puis **{{label activityDetail.tabs.exercises}}**. Sélectionne les séries mal nommées, touche **{{label strength.changeExercise}}** et choisis le bon exercice. **{{label strength.revertCorrection}}** remet comme avant.

Sur un mouvement enregistré dans Veloq avec une montre qui tournait en même temps, une série dont les répétitions ou le poids diffèrent du fichier de la montre affiche les chiffres de la montre en dessous. Touche-les pour les prendre. Tant que tu ne le fais pas, la série garde ce que tu as noté.

## Équipement

Si tu enregistres des séances de musculation dans Veloq, **{{label strength.equipment.title}}** (sous Enregistrement, puis les réglages de musculation) accueille tes barres, tes disques et tes poids fixes. Pendant l'enregistrement, Veloq te dit alors ce qu'il faut mettre de chaque côté de la barre.

## Le détail

[Chiffres de musculation](../advanced/strength-figures/) donne les calculs, et les cartes d'Insights sont dans [L'onglet Insights](../insights/).
