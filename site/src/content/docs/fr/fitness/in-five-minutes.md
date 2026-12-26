---
title: Fitness en cinq minutes
description: L'onglet Fitness, ses quatre pages, et l'idée qui explique à qui est le chiffre que tu regardes.
sidebar:
  order: 2
translatedFrom: 03c5f06898462946321bcda6efd0b1bcd316dabf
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
  - says: Trends opens on a Volume card, a bar a day for a week or a month and a bar a week beyond, stacked by sport, whose average leaves out the bar still running.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/fitness/derivations/pooled/totals.rs#volume_spans
  - says: Hours, distance or load is one choice for the Trends page, shared by the Volume card and the year comparison.
    proof: src/features/fitness/screens/FitnessScreen.tsx
  - says: The cards on a page can be hidden or reordered from the screen's edit sheet.
    proof: src/features/fitness/lib/fitnessLayout.ts
  - says: With no intervals.icu and no wellness source, the Fitness tab opens on Calendar.
    proof: src/shared/app/fitnessEntry.ts
  - says: Load, fitness, fatigue and form are intervals.icu's, and a library without intervals.icu has none.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/fitness/fitness_series.rs#clear_worked_out_figures
  - says: The Calendar page holds the Week plan card, eight rows a week, Monday to Sunday then Any day, with arrows to step the week and an Open plan row that opens the Plan screen on that week.
    proof: src/features/fitness/components/sections/WeekPlanCard.tsx
  - says: The week plan is kept on the phone and in its backup, and works with no intervals.icu account.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/week_plan/plan_read.rs#build_weeks
---

L'onglet **{{label navigation.fitness}}** est l'endroit où vivent les chiffres sur _toi_, par opposition aux chiffres sur une activité. À quel point tu es en forme, fatigué, comment se placent tes meilleurs efforts, quels sont tes seuils.

{{walk tab-fitness}}

## Quatre pages

Balaie sur le côté, ou touche le nom en haut.

- **{{label fitnessScreen.places.fitness}}** contient le graphique {{label fitnessScreen.fitnessAndFatigue}} et tes tendances de bien-être. [Forme, fatigue et fraîcheur](../fitness-fatigue-and-form/) explique comment le lire.
- **{{label fitnessScreen.places.calendar}}** est ton propre plan pour la semaine, la carte de la semaine et une année de jours colorés selon le temps passé en mouvement. [L'écran Plan](../the-plan-screen/) couvre le plan.
- **{{label fitnessScreen.places.performance}}** est ta courbe de puissance ou d'allure. [Courbes et meilleurs efforts](../curves-and-best-efforts/) en parle.
- **{{label fitnessScreen.places.trends}}** est ce que tu as fait : ton {{label fitnessScreen.volume}} sur la période, les zones d'entraînement, et cette année face à la précédente.

Sans intervals.icu ni source de bien-être, il n'y a pas de forme à montrer, donc l'onglet s'ouvre sur **{{label fitnessScreen.places.calendar}}**, qui a tes propres totaux.

Un seul sélecteur de période (d'une semaine à un an) règle l'étendue de Fitness, Performance et Tendances à la fois. Sur la page Fitness, le sélecteur surmonte une bande des jours de l'année, un bloc par jour, nuancé selon le temps passé en mouvement, avec la période choisie teintée derrière. Appuie ou glisse sur la bande pour choisir un jour : les graphiques de forme et de bien-être lisent ce jour, et **{{label fitnessScreen.clearDay}}** les remet comme avant. La page Calendrier affiche le même sélecteur et la même bande, si bien qu'un jour choisi sur l'une des deux pages est celui que les deux montrent. Sa carte de la semaine a son propre sélecteur semaine, mois et plus long. Performance a une rangée de trois icônes de sport (vélo, course à pied et natation) et nomme celui que tu choisis. Tant que tu n'en as pas choisi un, Veloq prend celui des trois que tu as le plus pratiqué récemment, ou tu peux définir **{{label settings.primarySport}}** dans les réglages. Tendances a une icône pour chaque type de sport que tu as pratiqué. Touches-en autant que tu veux, ou aucune pour tout compter. Choisir vélo, course à pied ou natation là-bas fait passer Performance sur la même courbe. Un sport sans courbe, comme une séance de muscu, laisse Performance où il était.

La carte **{{label fitnessScreen.volume}}** dessine une barre par jour pour une semaine ou un mois, et une barre par semaine, du lundi au dimanche, au-delà. Chaque barre est empilée par sport dans la couleur de ce sport, si bien qu'une semaine enchaînée de vélo et de course montre les deux. Choisis un sport dans la rangée au-dessus et seules ses barres restent, l'échelle redessinée pour s'y ajuster. Les deux chiffres au-dessus des barres sont la moyenne par jour ou par semaine et le total de la période. La moyenne ne compte que les barres terminées, donc celle encore en cours est dessinée en contour et laissée de côté. Touche ou glisse sur une barre pour mettre ses dates et ses chiffres aux mêmes deux endroits. **{{label stats.hours}}**, **{{label activity.distance}}** ou **{{label metrics.load}}** est un seul choix pour la page, et la comparaison des années le suit. La musculation n'a pas de distance, donc cette association donne un graphique vide qui le dit.

Tire vers le bas pour demander une synchronisation.

## Ton plan de la semaine

La page **{{label fitnessScreen.places.calendar}}** contient la carte **{{label weekPlan.title}}**, sous la carte de la semaine tant que tu ne les réordonnes pas. C'est le plan que tu écris pour la semaine, en huit lignes : du lundi au dimanche, puis **{{label weekPlan.anyDay}}**. Chaque ligne fait une ligne de haut, vide ou pleine, donc la carte ne change jamais de hauteur quand les données arrivent. Elle contient le plan et rien d'autre. Ce que tu as fait est sur la carte de la semaine en dessous et sur la page Fitness. Planifier à l'avance, revenir en arrière et attribuer ce que tu as fait sont sur [planifier ton entraînement](../planning/).

{{walk fitness-calendar}}

- Touche une ligne qui a une entrée pour ouvrir son jour.
- Touche une ligne vide pour ajouter une entrée à ce jour.
- Utilise les flèches en haut pour passer à une autre semaine.
- **{{label plan.open}}**, au pied, ouvre l'[écran Plan](../the-plan-screen/) sur la semaine que montre la carte, avec ce que tu avais prévu à côté de ce que tu as fait.

Le plan est gardé sur ton téléphone et dans sa sauvegarde. Il marche sans compte intervals.icu, et une bibliothèque Veloq faite seulement de fichiers, de Garmin ou d'une source de santé en a un tout pareil.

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
