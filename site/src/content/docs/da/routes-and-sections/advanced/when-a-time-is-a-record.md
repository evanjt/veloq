---
title: Hvornår en tid er en rekord
description: Hvorfor en aktivitet satte eller ikke satte en personlig rekord på en rute eller en strækning.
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

Du kørte en rute eller en strækning hurtigere end før, og den fik ikke en rekord, eller en aktivitet, du ventede var langsommere, gjorde. Denne side siger, hvilke tider der tæller, og hvorfor.

{{diagram effort-counts-for-record}}

En rekord er din hurtigste tællende indsats i én retning, for én sport. En aktivitet i den anden retning, eller i en anden sport, rangeres for sig.

En passage uden for distancebåndet rangeres ikke. Rundetabellen markerer den "Uden for distancebåndet", og den bliver stående på listen.

En passage, hvis tid blev projiceret over jord, optagelsen ikke dækkede, tegnes, men rangeres kun, når ingen passage i dens retning blev tidstaget på jorden. Ellers står den uden for rækkefølgen, så den aldrig tager en plads over den passage, der har rekorden.

{{walk section-laps-outside-band}}

## På en strækning

Hver tidstaget passage tæller. En passage tidstages, når du når porten i hver ende af strækningen, én på tværs af dens linje ved starten og én ved målet. En passage, der aldrig når begge porte, har ingen tid, så den tegnes, men rangeres ikke. [At læse en strækning](../../reading-a-section/) viser, hvordan en passage, der standser for tidligt, håndteres.

En strækning har ingen distancegrænse, fordi dens to porte fastlægger den jord, der tidstages.

## På en rute

En rute tidstages over en hel aktivitet, så en aktivitet, der skar et hjørne, ville slå rekorden ved at køre mindre jord. For at forhindre det tæller et forsøg kun med til en ruters rekord, når dets distance ligger tæt på rutens sædvanlige distance.

Den sædvanlige distance er medianen af distancen for rutens forsøg i den sport og retning. Båndet omkring den er {{fact routes.recordBandPercent}} % for cykling og løb og {{fact routes.recordBandOtherPercent}} % for enhver anden sport. Kanten er indenfor.

For eksempel har en rundtur, hvis forsøg har en median på 40 km, kørt på cykel, et bånd fra 38 til 42 km. <!-- figure: a worked example at the current band; the band itself is the fact above -->

| Forsøg | Distance | Tæller |
|---|---|---|
| Skåret af | 38,5 km | Nej, uden for båndet, så den tegnes, men tager aldrig rekorden <!-- figure: an attempt in the worked example --> |
| Kørt som sædvanligt | 40,2 km | Ja <!-- figure: an attempt in the worked example --> |
| Med en lille omvej | 41 km | Ja <!-- figure: an attempt in the worked example --> |
| Den lange vej rundt | 43 km | Nej <!-- figure: an attempt in the worked example --> |

Et forsøg uden for båndet er stadig på din liste, med sin egen tid. Det kan ikke være din rekord.

En rute har også brug for mindst tre tællende ture i den sport og retning, før nogen af dem er en rekord. Den hurtigste af to er det ikke endnu. Kopier af den samme tur tæller én gang. Rutesiden, feedet, notifikationen og Indsigter bruger alle den regel. En strækning har intet sådant minimum.

## Uafgjort og to runder

To indsatser med den samme tid rangerer den ældste først, da den satte mærket først. To runder af den samme tur rangeres i den rækkefølge, de blev kørt.

## Når reglen ændrer sig

Når en udgivelse ændrer, hvad der tæller som en passage, tæller appen hver strækning om ved næste åbning og viser de gamle tal, indtil de nye er klar.
