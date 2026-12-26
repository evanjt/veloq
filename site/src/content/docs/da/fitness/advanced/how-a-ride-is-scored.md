---
title: Sådan tælles tid i zoner
description: Hvordan Veloq tæller tiden i hver zone på telefonen for en aktivitet, intervals.icu ikke har, og hvorfor den ikke regner nogen belastning ud.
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

Når intervals.icu har en aktivitet, er dens belastning, intensitet og zonetider intervals.icu's, og Veloq viser dem, som de er. For hver anden aktivitet (en fil, du har importeret, en optagelse fra telefonen, en aktivitet fra en Garmin-nøgle) regner Veloq ingen belastning, intensitet, normaliseret effekt, effektivitet eller afkobling ud og viser hellere intet tal end et nul. Den tæller én ting selv: tiden i hver zone. Denne side giver regnestykket.

## Sekunderne

En optager kan logge en måling hvert sekund eller hvert par sekunder. Veloq fordeler hver måling over sekunderne til den næste, så en optager, der logger hvert par sekunder, stadig får dem alle med. Et hul på mere end {{fact rideScore.holdSeconds}} sekunder er et stop i optageren, og intet af det tæller som bevægelse.

## Tid i zoner

Hvert sekund effekt lægges i en zone, op til {{fact rideScore.zoneSlots}} af dem, og hvert sekund puls i en pulszone. Kanterne er dine egne, hvor du har sat dem, og ellers sportsindstillingerne fra intervals.icu. Effektzoner er sat i forhold til en FTP, så en aktivitet tæller kun effektzoner, når en FTP gælder på dens dag. En aktivitet uden både zoner og en FTP fra en kilde har ingen zonetider: Veloq falder ikke tilbage på sine egne zoner.

Hvor zonerne og tærsklerne kommer fra, står på [Tærskler og zoner](../thresholds-and-zones/).

## Normaliseret effekt for et interval

Når du vælger et interval på en aktivitets diagram, giver Veloq den normaliserede effekt for det interval. Den tager det glidende gennemsnit af effekt over {{fact rideScore.rollingSeconds}} sekunder, løfter hvert gennemsnit til fjerde potens, tager gennemsnittet af dem og så fjerderoden. Et interval, der er kortere end vinduet, har ingen. Det er et tal for det interval, du valgte, og det indgår ikke i nogen belastning.

## At indhente et stort bibliotek

Veloq tæller ældre aktiviteter {{fact rideScore.pageSize}} ad gangen, nyeste først, så telefonen forbliver responsiv, mens et stort bibliotek indhentes.
