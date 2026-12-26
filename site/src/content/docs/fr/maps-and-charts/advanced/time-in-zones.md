---
title: Temps par zone
description: D'où viennent les zones de fréquence cardiaque et de puissance d'une activité, et comment le temps dans chacune est compté.
sidebar:
  order: 5
translatedFrom: 8c5f373e8a983acb88b7809c7c80c56c7509e34a
claims:
  - says: The heart-rate bands of an activity are the first of the activity's own zones, the sport's zones in your sport settings, and a default fraction of max HR.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/screens/zones.rs#hr_zone_bounds
  - says: The default zones top out at 0.6, 0.7, 0.8, 0.9 and 1.0 of max HR.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/screens/zones.rs#DEFAULT_HR_ZONE_UPPER_FRACTIONS
  - says: A bound belongs to the zone it closes, and a reading above the top bound is in the top zone.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/screens/zones.rs#hr_zone_index
  - says: Max HR is taken from the activity's own zones, then a file's or a connector's figure, then the sport settings, then the default.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/screens/zones.rs#max_hr_for
  - says: The time in each heart-rate zone is the activity's own recorded times when they add up to something, and otherwise the heart-rate stream sorted into the bands.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/screens/zones.rs#activity_hr_zones
  - says: Power zones are percentages of the activity's FTP, and the zone after the last edge is open at the top; an activity with no FTP has no power bands.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/screens/zones.rs#activity_power_zones
  - says: The shares shown are whole numbers that add up to the total.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/screens/zones.rs#activity_hr_zones
  - says: The card names where max HR came from for the activity's own zones and for the sport settings, and for the default shows a note that links to the thresholds.
    proof: src/features/activity/components/HRZonesChart.tsx#HRZonesChart
---

L'onglet Graphiques d'une activité a **{{label activity.timeInHRZones}}** et **{{label activity.timeInPowerZones}}** : pour chaque zone, la plage qu'elle couvre, le temps passé dedans et sa part. Cette page dit d'où viennent ces plages et ces temps.

{{walk activity-zones}}

## Zones de fréquence cardiaque

Chaque zone est une plage de battements par minute, écrite par sa borne haute. Les bornes viennent du premier de ces cas qui en a :

1. les zones propres de l'activité, telles qu'elle a été enregistrée ;
2. les zones du sport dans tes réglages du sport ;
3. une valeur par défaut : les zones montent jusqu'à 0,6, 0,7, 0,8, 0,9 et 1,0 de la FC max.

Une borne appartient à la zone qu'elle ferme, donc une mesure exactement sur une borne est dans la zone du dessous. Une mesure au-dessus de la borne haute est dans la zone du haut. Une mesure qui n'est pas un nombre positif n'est dans aucune.

### Quelle FC max

Les zones par défaut ont besoin d'une FC max, et la carte dit laquelle elle a utilisée. Veloq prend la première qu'il a, dans cet ordre :

1. la borne haute des zones propres de l'activité ;
2. un chiffre venu d'un fichier ou d'un connecteur ;
3. la FC max de tes réglages du sport pour ce sport ;
4. une valeur de repli de {{fact zones.defaultMaxHr}} bpm.

L'en-tête dit **{{label activity.zoneMaxFromActivity}}** ou **{{label activity.zoneMaxFromSettings}}** pour la première et la troisième. Quand le repli a servi, la carte le dit, « {{label activity.zoneMaxDefault}} », et renvoie vers les réglages des seuils, puisque {{label activity.zoneMaxDefaultHint}}.

### Le temps dans chaque zone

Si l'activité porte son propre temps dans chaque zone, et que ces temps font un total non nul, c'est ce que la carte montre. Sinon, Veloq range le flux de fréquence cardiaque dans les bandes, chaque mesure comptant pour la durée où elle a été tenue. Les parts sont des nombres entiers dont la somme est le total.

## Zones de puissance

Les zones de puissance sont des pourcentages de la FTP de l'activité. Les bornes hautes des zones sont enregistrées en pourcentages de celle-ci, et la zone après la dernière borne n'a pas de limite haute. Les temps sont ceux de l'activité, un par zone. Une activité sans FTP n'a pas de bandes de puissance, puisqu'il n'y a rien dont prendre les pourcentages.
