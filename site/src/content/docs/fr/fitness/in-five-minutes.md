---
title: Fitness en cinq minutes
description: L'onglet Fitness, ses quatre pages, et l'idée qui explique à qui est le chiffre que tu regardes.
sidebar:
  order: 2
translatedFrom: 3c57dc3e4abf3463f82c616ca3eff6ca147ce3ed
claims:
  - says: The Fitness tab has four pages, Fitness, Calendar, Performance and Trends.
    proof: src/features/fitness/screens/FitnessScreen.tsx
  - says: One range picker serves the Fitness, Performance and Trends pages, and Performance picks one sport of cycling, running and swimming from a row of icons.
    proof: src/features/fitness/components/FitnessSportRow.tsx
  - says: Trends offers an icon for every sport family the library holds, any number of them chosen, none chosen meaning every sport.
    proof: src/features/fitness/components/TrendsSportRow.tsx
  - says: Choosing cycling, running or swimming on Trends puts Performance on that sport's curve, and choosing a sport with no curve leaves Performance as it was.
    proof: src/features/fitness/screens/FitnessScreen.tsx
  - says: On the Fitness page the range picker sits over a strip of the year's days, and pressing or dragging on it selects a day that the fitness and wellness charts read until it is cleared.
    proof: src/features/stats/components/PeriodDayBar.tsx
  - says: The cards on a page can be hidden or reordered from the screen's edit sheet.
    proof: src/features/fitness/lib/fitnessLayout.ts
  - says: Load, fitness, fatigue and form are intervals.icu's, and a library without intervals.icu has none.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/fitness/fitness_series.rs#clear_worked_out_figures
---

L'onglet **{{label navigation.fitness}}** est l'endroit où vivent les chiffres sur _toi_, par opposition aux chiffres sur une activité. À quel point tu es en forme, fatigué, comment se placent tes meilleurs efforts, quels sont tes seuils.

{{walk tab-fitness}}

## Quatre pages

Balaie sur le côté, ou touche le nom en haut.

- **{{label fitnessScreen.places.fitness}}** contient le graphique {{label fitnessScreen.fitnessAndFatigue}} et tes tendances de bien-être. [Forme, fatigue et fraîcheur](../fitness-fatigue-and-form/) explique comment le lire.
- **{{label fitnessScreen.places.calendar}}** est la carte de la semaine, une année de jours colorés selon le temps passé en mouvement, et cette année face à la précédente.
- **{{label fitnessScreen.places.performance}}** est ta courbe de puissance ou d'allure. [Courbes et meilleurs efforts](../curves-and-best-efforts/) en parle.
- **{{label fitnessScreen.places.trends}}** regroupe les zones d'entraînement, la FTP estimée, le seuil et le découplage aérobie.

Un seul sélecteur de période (d'une semaine à un an) règle l'étendue de Fitness, Performance et Tendances à la fois. Sur la page Fitness, le sélecteur surmonte une bande des jours de l'année, un bloc par jour, nuancé selon le temps passé en mouvement, avec la période choisie teintée derrière. Appuie ou glisse sur la bande pour choisir un jour : les graphiques de forme et de bien-être lisent ce jour, et **{{label fitnessScreen.clearDay}}** les remet comme avant. La page Calendrier n'en a pas, et sa carte de la semaine a son propre sélecteur semaine, mois et plus long. Performance a une rangée de trois icônes de sport (vélo, course à pied et natation) et nomme celui que tu choisis. Tant que tu n'en as pas choisi un, Veloq prend celui des trois que tu as le plus pratiqué récemment, ou tu peux définir **{{label settings.primarySport}}** dans les réglages. Tendances a une icône pour chaque type de sport que tu as pratiqué. Touches-en autant que tu veux, ou aucune pour tout compter. Choisir vélo, course à pied ou natation là-bas fait passer Performance sur la même courbe. Un sport sans courbe, comme une séance de muscu, laisse Performance où il était.

Tire vers le bas pour demander une synchronisation.

## L'idée essentielle : à qui est le chiffre

La charge, la forme, la fatigue et la fraîcheur sont celles d'intervals.icu. Veloq les montre telles qu'intervals.icu les sert et n'en calcule aucune lui-même :

- **Seulement intervals.icu.** Chaque chiffre est celui d'intervals.icu.
- **intervals.icu plus d'autres sources** (fichiers, Garmin, enregistrements du téléphone lui-même). La forme, la fatigue et la fraîcheur sont les jours d'intervals.icu. Une activité qu'intervals.icu ne détient pas n'a pas de charge et n'ajoute rien.
- **Pas d'intervals.icu.** Il n'y a ni charge, ni forme, ni fatigue, ni fraîcheur. Les totaux, le calendrier, les courbes, les meilleurs efforts et le bien-être sont toujours là.

[À qui est le chiffre](../whose-number-it-is/) donne le détail, et la courte liste de ce que tu n'as pas sans intervals.icu.

## Deux choses à faire en premier

1. Ouvre le bouton **{{label fitnessScreen.understandingMetrics}}** du graphique. Il dit ce que sont les chiffres et d'où ils viennent.
2. Vérifie tes seuils. Ils viennent de tes sources, et tes zones comme le temps passé dans chacune les suivent. [Seuils et profil](../thresholds-and-profile/) dit d'où vient chacun.

## Le détail

Quand tu veux la méthode derrière un chiffre, les [pages avancées](../#the-detail) donnent le calcul.
