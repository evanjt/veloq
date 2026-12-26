---
title: Hoe tijd in zones wordt geteld
description: Hoe Veloq op de telefoon de tijd in elke zone telt voor een activiteit die intervals.icu niet heeft, en waarom het geen belasting uitrekent.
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

Heeft intervals.icu een activiteit, dan zijn belasting, intensiteit en zonetijden van intervals.icu, en Veloq toont ze zoals ze zijn. Voor elke andere activiteit (een bestand dat je importeerde, een opname van de telefoon, een activiteit van een Garmin-sleutel) rekent Veloq geen belasting, intensiteit, genormaliseerd vermogen, efficiëntie of ontkoppeling uit. Het toont dan geen cijfer in plaats van een nul. Eén ding telt Veloq zelf: de tijd in elke zone. Deze pagina geeft de rekensom.

## De seconden

Een recorder logt misschien elke seconde een meting, of om de paar seconden. Veloq spreidt elke meting over de seconden tot de volgende, dus een recorder die om de paar seconden logt telt ze toch allemaal. Een gat van meer dan {{fact rideScore.holdSeconds}} seconden is een stop van de recorder, en daarvan telt niets mee als bewegen.

## Tijd in zones

Elke seconde vermogen komt in een zone, maximaal {{fact rideScore.zoneSlots}} stuks, en elke seconde hartslag in een hartslagzone. De grenzen zijn je eigen, als je ze instelde, anders de sportinstellingen van intervals.icu. Vermogenszones hangen aan een FTP, dus een activiteit telt vermogenszones alleen als er op haar dag een FTP geldt. Een activiteit zonder zones en zonder FTP uit een bron heeft geen zonetijden. Veloq valt niet terug op eigen zones.

Waar de zones en drempels vandaan komen staat op [Drempels en zones](../thresholds-and-zones/).

## Genormaliseerd vermogen voor een bereik

Kies je een bereik op de grafiek van een activiteit, dan geeft Veloq het genormaliseerd vermogen voor dat bereik. Het neemt het voortschrijdend gemiddelde van het vermogen over {{fact rideScore.rollingSeconds}} seconden, verheft elk gemiddelde tot de vierde macht, middelt die en neemt dan de vierdemachtswortel. Een bereik dat korter is dan het venster heeft er geen. Het is een cijfer voor het bereik dat je koos, en het gaat in geen enkele belasting.

## Een grote bibliotheek inhalen

Veloq telt oudere activiteiten met {{fact rideScore.pageSize}} tegelijk, nieuwste eerst, zodat de telefoon vlot blijft terwijl een grote bibliotheek bijkomt.
