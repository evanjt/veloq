---
title: Lire la forme, la fatigue et la fraîcheur
description: Ce que signifient les trois lignes du graphique Fitness, comment lire les zones de forme, et ce que le calendrier et la carte de la semaine apportent.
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

Le graphique {{label fitnessScreen.fitnessAndFatigue}} est la première chose de la page {{label fitnessScreen.places.fitness}}, et celle pour laquelle la plupart des gens ouvrent Veloq.

{{walk tab-fitness}}

## Les trois chiffres

- **La forme physique (fitness)** est ta charge d'entraînement moyennée sur une longue période, {{fact fitness.defaultDays.fitness}} jours sauf indication contraire d'intervals.icu. Elle monte lentement et redescend lentement. C'est ce que tu as construit.
- **La fatigue** est la même charge moyennée sur une courte période, {{fact fitness.defaultDays.fatigue}} jours. Elle saute après une semaine dure et retombe après du repos. C'est ce que tu portes.
- **La fraîcheur (form)** est la forme physique moins la fatigue. Positive, tu portes moins que ce que tu as construit. Négative, tu puises dedans.

Les trois viennent d'intervals.icu, qui les calcule à partir des charges qu'il détient. Veloq les montre telles quelles et n'y ajoute rien : une activité qu'intervals.icu ne détient pas n'en fait bouger aucune. Une bibliothèque sans intervals.icu n'a pas de graphique de forme.

## Les zones

Le graphique de fraîcheur sous les lignes est coloré en zones :

- **{{label formZones.highRisk}}**, très négative : beaucoup de fatigue pour la forme qu'il y a derrière.
- **{{label formZones.optimal}}** : la plage où l'on fait d'ordinaire l'entraînement dur.
- **{{label formZones.greyZone}}**, autour de zéro : ni fatigué ni frais.
- **{{label formZones.fresh}}** : reposé, prêt à courir une compétition.
- **{{label formZones.transition}}** : tellement reposé que tu as probablement perdu de la forme.

Les bornes exactes et le calcul sont dans [forme, fatigue et fraîcheur](../advanced/fitness-fatigue-and-form/). Ce sont des repères, pas des règles. Beaucoup de gens se sentent bien au bord d'une zone et mal en plein milieu d'une autre.

**{{label settings.formDisplay}}** dans les réglages {{label settings.display}} choisit si la fraîcheur s'affiche en nombre ou en pourcentage de la forme physique. **{{label settings.formDisplayAuto}}** suit ton profil intervals.icu, et affiche un nombre si tu n'en as pas.

## Lire une journée

Fais glisser ton doigt sur le graphique pour lire n'importe quel jour. La petite grille sous la période représente ta dernière année, un carré par jour, et les carrés teintés sont la période choisie. Appuie ou glisse dessus : la date du jour, ses activités et son temps de mouvement prennent la place de la période. Touche cette ligne et la journée s'ouvre. Si tu as fait plusieurs choses ce jour-là, tu choisis laquelle. La croix ramène la période.

**{{label fitnessScreen.rampRate}}** est de combien ta forme a changé sur la semaine écoulée, telle que la donne intervals.icu. Une montée raide, c'est comme ça que les gens se blessent : surveille-la après un bloc de semaines dures.

Touche **{{label fitnessScreen.understandingMetrics}}** pour voir les jours retenus et d'où viennent les chiffres. [À qui est le chiffre](../whose-number-it-is/) explique pourquoi c'est important.

## La page calendrier

**{{label fitnessScreen.places.calendar}}** te donne une autre vue des mêmes semaines :

- La **carte de la semaine** compare cette semaine, ce mois ou une période plus longue à la période précédente de même durée : activités, temps, distance et charge. Elle n'affiche aucune flèche tant que les deux périodes ne sont pas entièrement sur ton téléphone.
- Le **calendrier d'activité** couvre jusqu'à un an de jours, colorés selon le temps de mouvement total. Touche et fais glisser pour lire la forme, la fatigue, la fraîcheur, le sommeil et le poids d'un jour.
- La **comparaison annuelle** met cette année face à la précédente, mois par mois.

Si un message dit qu'une partie de la période n'est pas encore téléchargée, touche-le et la feuille d'historique te laisse récupérer le reste.
