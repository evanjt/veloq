---
title: Comment le temps par zone est compté
description: Comment Veloq compte le temps passé dans chaque zone sur le téléphone pour une activité qu'intervals.icu ne détient pas, et pourquoi il ne calcule aucune charge.
sidebar:
  order: 1
translatedFrom: e37dbaecff8f57929cb6c6ae3d6ae54911b5193b
claims:
  - says: Veloq works out no load, intensity, normalised power, efficiency or decoupling for an activity, and clears any an earlier version worked out.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/fitness/fitness_series.rs#clear_worked_out_figures
  - says: An activity intervals.icu serves keeps the zone times intervals.icu gave, and Veloq counts none for it.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/fitness/ride_metrics.rs#settle_zone_times
  - says: A reading is held across the gap to the next one up to a limit, and a longer gap counts as one second.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/fitness/ride_metrics.rs#held_seconds
  - says: Time in zones is counted per second, with up to seven power zones, against the zones the athlete or the sport settings gave, and power zones only with an FTP.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/fitness/ride_metrics.rs#zone_times
  - says: Normalised power for a range picked on an activity is the fourth root of the mean fourth power of a rolling mean, and a range shorter than the window has none.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/fitness/ride_metrics.rs#range_normalised_power
  - says: Older activities are counted in pages, newest first.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/fitness/ride_metrics.rs#run_pass
---

Quand intervals.icu détient une activité, sa charge, son intensité et ses temps par zone sont ceux d'intervals.icu, et Veloq les montre tels quels. Pour toute autre activité (un fichier importé, un enregistrement du téléphone, une activité venue d'une clé Garmin), Veloq ne calcule ni charge, ni intensité, ni puissance normalisée, ni efficacité, ni découplage, et n'affiche aucun chiffre plutôt qu'un zéro. Il compte une seule chose lui-même : le temps passé dans chaque zone. Cette page donne l'arithmétique.

## Les secondes

Un enregistreur peut noter une mesure chaque seconde ou toutes les quelques secondes. Veloq étale chaque mesure sur les secondes jusqu'à la suivante, donc un enregistreur qui note toutes les quelques secondes les compte quand même toutes. Un trou de plus de {{fact rideScore.holdSeconds}} secondes est un arrêt de l'enregistreur, et rien n'en compte comme du mouvement.

## Le temps par zone

Chaque seconde de puissance va dans une zone, jusqu'à {{fact rideScore.zoneSlots}} au total, et chaque seconde de fréquence cardiaque dans une zone de fréquence cardiaque. Les limites sont les tiennes quand tu les as réglées, sinon celles des réglages du sport d'intervals.icu. Les zones de puissance se fixent par rapport à une FTP, donc une activité ne compte des zones de puissance que si une FTP s'applique à son jour. Une activité sans zones ni FTP venues d'une source n'a pas de temps par zone : Veloq ne se rabat pas sur des zones à lui.

D'où viennent les zones et les seuils, c'est sur [Seuils et zones](../thresholds-and-zones/).

## La puissance normalisée d'une plage

Quand tu choisis une plage sur le graphique d'une activité, Veloq donne la puissance normalisée de cette plage. Il prend la moyenne glissante de la puissance sur {{fact rideScore.rollingSeconds}} secondes, élève chaque moyenne à la puissance quatre, fait la moyenne de ces valeurs, puis en prend la racine quatrième. Une plage plus courte que la fenêtre n'en a pas. C'est un chiffre pour la plage choisie, et il n'entre dans aucune charge.

## Rattraper une grande bibliothèque

Veloq compte les anciennes activités {{fact rideScore.pageSize}} à la fois, des plus récentes aux plus anciennes, pour que le téléphone reste fluide pendant qu'une grande bibliothèque se met à jour.
