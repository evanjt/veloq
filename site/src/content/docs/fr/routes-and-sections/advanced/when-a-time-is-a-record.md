---
title: Quand un temps est un record
description: Pourquoi une activité a ou n'a pas établi un record personnel sur un itinéraire ou une section.
sidebar:
  order: 3
translatedFrom: d9c66e8151b6110d092fb4420a7d8701951bdd8c
claims:
  - says: Passes are ranked within their direction, with 1 for the quickest.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/sections/progress.rs#stamp_ranks
  - says: A pass counts when it is inside the route's distance band and its time is positive and finite.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/sections/progress.rs#counts
  - says: Equal times rank the older pass first, since it set the mark first.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/sections/progress.rs#stamp_ranks
  - says: A pass has a time only when it reaches both gates within the matcher's slack.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/sections/lap_timing.rs
  - says: A route's record counts an attempt only when its distance is within the sport's band of the median distance of the route's attempts in that sport and direction.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/records.rs#counted_for_route_record
  - says: A route's record needs at least three counted outings in that sport and direction.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/records.rs#MIN_ROUTE_RECORD_ATTEMPTS
  - says: The band is 5% for cycling and running and 10% for every other sport.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/records.rs#route_distance_band
  - says: The stored counts and times are recounted when the pass rule changes between versions.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/sections/pass_rule.rs#PASS_RULE_VERSION
---

Tu as parcouru un itinéraire ou une section plus vite qu'avant et ça n'a pas donné de record, ou une activité que tu croyais plus lente en a décroché un. Cette page dit quels temps comptent et pourquoi.

{{diagram effort-counts-for-record}}

Un record est ton effort compté le plus rapide dans un sens, pour un sport. Une activité dans l'autre sens, ou dans un autre sport, est classée à part.

Un passage hors de la bande de distance n'est pas classé. Le tableau des tours le marque « Outside the distance band », et il reste listé.

Un passage dont le temps a été projeté sur un terrain que l'enregistrement n'a pas couvert est dessiné, mais il n'est classé que si aucun passage de son sens n'a été chronométré sur le terrain. Sinon il reste hors du classement, et ne prend donc jamais une place au-dessus du passage qui détient le record.

{{walk section-laps-outside-band}}

## Sur une section

Chaque passage chronométré compte. Un passage est chronométré quand tu atteins la porte à chaque bout de la section, une qui coupe sa ligne au départ et une à l'arrivée. Un passage qui n'atteint jamais les deux portes n'a pas de temps, donc il est dessiné mais pas classé. [Lire une section](../../reading-a-section/) montre comment un passage qui s'arrête avant la fin est traité.

Une section n'a pas de limite de distance, parce que ses deux portes fixent le terrain chronométré.

## Sur un itinéraire

Un itinéraire est chronométré sur une activité entière, donc une activité qui a coupé un virage battrait le record en parcourant moins de terrain. Pour éviter ça, une tentative ne compte pour le record d'un itinéraire que si sa distance est proche de la distance habituelle de l'itinéraire.

La distance habituelle est la médiane des distances des tentatives de l'itinéraire dans ce sport et ce sens. La bande autour est de {{fact routes.recordBandPercent}} % pour le vélo et la course à pied, et de {{fact routes.recordBandOtherPercent}} % pour tous les autres sports. Le bord est inclus.

Par exemple, une boucle dont les tentatives ont une médiane de 40 km, parcourue à vélo, a une bande de 38 à 42 km. <!-- figure: a worked example at the current band; the band itself is the fact above -->

| Tentative | Distance | Compte |
|---|---|---|
| Raccourcie | 38,5 km | Non, hors de la bande, donc dessinée mais elle ne prend jamais le record <!-- figure: an attempt in the worked example --> |
| Comme d'habitude | 40,2 km | Oui <!-- figure: an attempt in the worked example --> |
| Avec un petit détour | 41 km | Oui <!-- figure: an attempt in the worked example --> |
| Par le grand tour | 43 km | Non <!-- figure: an attempt in the worked example --> |

Une tentative hors de la bande reste dans ta liste, avec son propre temps. Elle ne peut pas être ton record.

Un itinéraire demande aussi au moins trois sorties comptées dans ce sport et ce sens avant que l'une d'elles soit un record. La plus rapide de deux n'en est pas encore un. Les copies d'une même sortie comptent une fois. La page de l'itinéraire, le fil, la notification et Insights suivent tous cette règle. Une section n'a pas ce minimum.

## Égalités et deux tours

Deux efforts au même temps classent le plus ancien en premier, puisque c'est lui qui a posé la marque. Deux tours d'une même sortie sont classés dans l'ordre où ils ont été parcourus.

## Quand la règle change

Quand une version change ce qui compte comme un passage, l'appli recompte chaque section à l'ouverture suivante et affiche les anciens comptes jusqu'à ce que les nouveaux soient prêts.
