---
title: Les pages d'analyse
description: Ce que Volume, Curves, Zones, Periods et Explore calculent sur un ordinateur, et les limites et règles derrière chaque chiffre.
sidebar:
  order: 1
translatedFrom: 5bfd95b778851f01aa1c52a9bc0b9dd51dd30d2c
claims:
  - says: The Analysis group lists Fitness, Volume, Curves, Zones, Periods, Explore and Insights.
    proof: web/connect/pages.ts#NAV
  - says: Volume groups by week, month or year, measures time, distance, climb, load or the count of activities, and draws totals or a running total through the year.
    proof: web/connect/volume.ts#MEASURES
  - says: A power curve is read for cycling, a pace curve for running and swimming, and a heart rate curve for cycling and running.
    proof: web/connect/curves.ts#KIND_SPORTS
  - says: Grade-adjusted pace is offered for a running pace curve.
    proof: web/connect/curves.ts
  - says: Power zones are set for cycling only, and the other sports are read by heart rate.
    proof: web/connect/zones.ts#hasPowerZones
  - says: Zones groups time by week or month and shows it as time or as a share.
    proof: web/connect/zones.ts#zonesChoices
  - says: Explore draws any of thirteen figures against another, or a figure against the date.
    proof: web/connect/explore.ts#FIGURES
  - says: Explore fits an ordinary least squares line, and its spread is the square root of the squared residuals over the points less two, and zero for two points.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/fitness/activity_columns.rs#fit_line
  - says: No line is drawn for fewer than two points or for points that all share one horizontal value.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/fitness/activity_columns.rs#fit_line
  - says: Normalised power, efficiency factor and decoupling are intervals.icu's, and are blank for an activity it does not hold.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/fitness/ride_metrics.rs
  - says: A change on Periods is marked only when it passes a deadband set for each figure, and fatigue, form, climb and load carry no good or bad.
    proof: modules/veloqrs/rust/veloqrs/src/stats/trend_table.rs#TREND_METRICS
  - says: The percentage change is the move over the earlier total, rounded, and absent when the earlier total is not above zero.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/screens/trends.rs#stat_trend
  - says: No change is judged while either period is not fully on the phone.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/screens/trends.rs#summary_comparison
---

Les pages d'analyse sont dans le groupe **{{label connectPage.nav.analysis}}** de la barre latérale. Elles lisent la même bibliothèque que le téléphone et ajoutent les choix qu'un grand écran permet : n'importe quelle période, plusieurs sports à la fois, et chaque choix gardé dans l'adresse de la page, donc un favori ou un lien copié rouvre le même graphique.

{{walk connect-fitness}}

## Volume

**{{label connectPage.volume.bucketLabel}}** est une semaine, un mois ou une année. **{{label connectPage.volume.measureLabel}}** est le temps, la distance, le dénivelé, la charge ou le nombre d'activités. **{{label connectPage.volume.viewLabel}}** donne les totaux de chaque tranche, ou **{{label connectPage.volume.view.cumulative}}**, qui court sur l'année. Les activités sans charge enregistrée sont comptées à part, pour qu'un total de charge ne soit jamais lu comme si elles valaient zéro.

## Curves

Une courbe est le meilleur chiffre que tu as tenu pour chaque durée, pour un sport à la fois : la puissance pour le vélo, l'allure pour la course et la natation, et la fréquence cardiaque pour le vélo et la course. Une courbe d'allure en course peut être **{{label connectPage.curves.gap}}**.

Un graphique contient jusqu'à {{fact link.curveWindows}} fenêtres, chacune une période, donc cette année peut se poser sur {{label connectPage.curves.lastYearSameDates}}. Une fenêtre sans effort dedans le dit au lieu de dessiner une ligne plate.

## Zones

**{{label connectPage.zones.kind}}** est la puissance ou la fréquence cardiaque. Les zones de puissance ne sont définies que pour le vélo, et tout autre sport se lit à la fréquence cardiaque. Le temps dans chaque zone est regroupé par semaine ou par mois et montré en temps ou en part. Les zones sont celles des réglages, donc changer un seuil déplace ce que cette page compte. [Seuils et zones](../../../fitness/advanced/thresholds-and-zones/) dit d'où elles viennent.

## Periods

Deux périodes côte à côte, **{{label connectPage.periods.a}}** et **{{label connectPage.periods.b}}**, avec le total de chaque chiffre et l'écart entre elles. **{{label connectPage.periods.swap}}** les échange.

Les panneaux de temps en zone et de courbe lisent un seul sport, choisi au-dessus et gardé dans l'adresse. La page démarre sur le sport qui a le plus de temps sur les deux périodes. Le vélo se lit à la puissance. La course et la natation se lisent à la fréquence cardiaque pour les zones et à l'allure pour la courbe.

Une marque n'est dessinée que lorsque l'écart dépasse une zone morte propre au chiffre : la forme physique et la fatigue doivent bouger de plus d'un point, et la forme du jour du double, puisqu'elle est la différence des deux. Le pourcentage est l'écart rapporté au total précédent, arrondi à l'entier, et il est omis quand le total précédent est nul.

La fatigue, la forme du jour, le dénivelé et la charge ne portent ni bon ni mauvais, parce qu'un chiffre plus haut n'est ni l'un ni l'autre. La forme physique, ainsi que les heures, les activités et la distance d'une semaine, si.

Quand l'une des périodes n'est pas entièrement sur le téléphone, la page dit **{{label connectPage.periods.partial}}** Le total de ce que le téléphone détient n'est pas le total de la période, donc un écart par rapport à lui serait un écart que tu n'as jamais fait.

## Explore

**{{label connectPage.explore.xAxis}}** et **{{label connectPage.explore.yAxis}}** prennent chacun l'un de treize chiffres, et l'axe horizontal peut à la place être la **{{label connectPage.explore.figure.date}}**, qui dessine un chiffre dans le temps. La lecture contient les {{fact link.exploreMostActivities}} activités les plus récentes de la période, donc une large période sur une grande bibliothèque dessine les récentes.

La droite est un ajustement par moindres carrés ordinaires, `y = a + bx`. L'écart à côté dit à quelle distance de la droite se tiennent les points : la racine carrée de la somme des carrés des écarts divisée par le nombre de points moins deux. Une droite passant par une seule paire les ajuste exactement, donc leur écart est zéro. Aucune droite n'est tracée pour un seul point, ou quand tous les points partagent la même valeur horizontale.

Trois des chiffres viennent d'intervals.icu, et Veloq n'en calcule aucun : **{{label connectPage.explore.figure.normalisedPower}}**, **{{label connectPage.explore.figure.efficiencyFactor}}** et **{{label connectPage.explore.figure.decoupling}}**. Une activité qu'intervals.icu ne détient pas est vide pour les trois, pas à zéro.
