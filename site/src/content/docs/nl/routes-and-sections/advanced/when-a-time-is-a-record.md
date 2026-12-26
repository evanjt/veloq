---
title: Wanneer een tijd een record is
description: Waarom een activiteit wel of geen persoonlijk record op een route of sectie zette.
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

Je reed een route of sectie sneller dan eerder en kreeg geen record, of een activiteit waarvan je dacht dat hij trager was, kreeg er wel een. Deze pagina zegt welke tijden tellen en waarom.

{{diagram effort-counts-for-record}}

Een record is je snelste getelde inspanning in één richting, voor één sport. Een activiteit in de andere richting, of in een andere sport, wordt apart gerangschikt.

Een passage buiten de afstandsband wordt niet gerangschikt. De rondetabel markeert hem met "Outside the distance band" en hij blijft in de lijst staan.

Een passage waarvan de tijd is geprojecteerd over grond die de opname niet dekte, wordt wel getekend, maar alleen gerangschikt als geen passage in zijn richting op de grond zelf is getimed. Anders staat hij buiten de volgorde, zodat hij nooit een plek boven de passage met het record krijgt.

{{walk section-laps-outside-band}}

## Op een sectie

Elke getimede passage telt. Een passage is getimed als je de poort aan elk uiteinde van de sectie bereikt, één over zijn lijn bij de start en één bij de finish. Een passage die niet beide poorten bereikt heeft geen tijd, dus hij wordt getekend maar niet gerangschikt. [Een sectie lezen](../../reading-a-section/) laat zien hoe een passage die te vroeg stopt wordt behandeld.

Een sectie heeft geen afstandslimiet, want zijn twee poorten leggen vast welke grond wordt getimed.

## Op een route

Een route wordt over een hele activiteit getimed, dus een activiteit die een bocht afsneed zou het record verslaan door minder grond te rijden. Om dat te stoppen telt een poging alleen mee voor het record van een route als zijn afstand dicht bij de gebruikelijke afstand van de route ligt.

De gebruikelijke afstand is de mediaan van de afstanden van de pogingen op de route in die sport en richting. De band eromheen is {{fact routes.recordBandPercent}}% voor wielrennen en hardlopen, en {{fact routes.recordBandOtherPercent}}% voor elke andere sport. De rand zit erbinnen.

Een voorbeeld: een lus waarvan de pogingen een mediaan van 40 km hebben, op de fiets gereden, heeft een band van 38 tot 42 km. <!-- figure: a worked example at the current band; the band itself is the fact above -->

| Poging | Afstand | Telt mee |
|---|---|---|
| Ingekort | 38,5 km | Nee, buiten de band, dus hij wordt getekend maar krijgt nooit het record <!-- figure: an attempt in the worked example --> |
| Gewoon gereden | 40,2 km | Ja <!-- figure: an attempt in the worked example --> |
| Met een kleine omweg | 41 km | Ja <!-- figure: an attempt in the worked example --> |
| De lange weg om | 43 km | Nee <!-- figure: an attempt in the worked example --> |

Een poging buiten de band staat nog gewoon in je lijst, met zijn eigen tijd. Hij kan alleen niet je record zijn.

Een route heeft ook minstens drie getelde ritten in die sport en richting nodig voor een ervan een record is. De snellere van twee is dat nog niet. Kopieën van dezelfde rit tellen één keer. De routepagina, de feed, de melding en Inzichten gebruiken allemaal deze regel. Een sectie heeft zo'n minimum niet.

## Gelijke tijden en twee rondes

Twee inspanningen met dezelfde tijd rangschikken de oudste eerst, want die zette de maat als eerste. Twee rondes van één rit worden gerangschikt in de volgorde waarin ze zijn gereden.

## Als de regel verandert

Als een release verandert wat als passage telt, telt de app bij de eerstvolgende keer openen elke sectie opnieuw en toont hij de oude tellingen tot de nieuwe klaar zijn.
