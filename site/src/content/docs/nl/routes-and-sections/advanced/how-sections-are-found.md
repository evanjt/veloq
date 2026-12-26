---
title: Hoe secties worden gevonden
description: De regel van de detector voor wat een sectie is, stap voor stap.
sidebar:
  order: 1
translatedFrom: 0e6a3e2c783c5ddaffd388bc22fc1d7248612969
claims:
  - says: A section is a maximal corridor stretch of near-constant traffic composition.
    proof: modules/veloqrs/rust/tracematch/src/sections/unified.rs
  - says: Tracks are rasterised into a coverage grid of cells about 100 metres across, recording which tracks pass through each cell and how many times.
    proof: modules/veloqrs/rust/tracematch/src/sections/unified.rs
  - says: A boundary between two stretches survives only where the diverging branch is itself a section.
    proof: modules/veloqrs/rust/tracematch/src/sections/unified.rs
  - says: A section's line is the medoid activity's own points, never an average.
    proof: modules/veloqrs/rust/tracematch/src/sections/mod.rs#FrequentSection
  - says: A fork must carry 15 percent of the traffic by default to split a stretch.
    proof: modules/veloqrs/rust/tracematch/src/sections/mod.rs#default_divergence_threshold
  - says: Detection is run over one pool of all sports by default, and the sport is derived from the traversals afterwards.
    proof: modules/veloqrs/rust/tracematch/src/sections/mod.rs#pool_sports
  - says: The visit floor depends on length, from two visits for 800 metres and over to six under 200 metres, with one more when the library holds over 200 activities.
    proof: modules/veloqrs/rust/tracematch/src/sections/unified.rs#required_visits_for_length
  - says: A line that moves more than 10 metres sideways is redrawn only after three activities in a row draw it there.
    proof: modules/veloqrs/rust/tracematch/src/sections/identity.rs#RECUT_SIDEWAYS_M
---

Eén regel bepaalt wat een sectie is: **een maximaal stuk corridor met vrijwel constante verkeerssamenstelling.** De rest van deze pagina haalt die zin uit elkaar.

{{diagram stretch-becomes-section}}

## 1. Bewijs

Elke track wordt over een raster van cellen van ongeveer {{fact sections.cellMetres}} meter breed gelegd. Voor elke cel noteert de detector welke tracks erdoor lopen, en of elk één, twee of drie of meer keer passeert. De telling houdt rekening met hoogte, dus de benen van een serpentine blazen hem niet op.

## 2. Verkeer indelen

Naburige cellen worden samengevoegd als dezelfde tracks erdoor lopen, op één track na voor gps-zwalk, en die tracks even vaak passeren. Twee cellen naast elkaar op één brede weg voegen samen. Een splitsing knipt het stuk door. Dat doet ook een verandering in hoe vaak de weg wordt gebruikt: de steel van een lollipop wordt twee keer bereden en de lus één keer, en steel en lus zijn verschillende stukken.

De splitsgevoeligheid is het aandeel verkeer dat een aftakking moet dragen voor hij als splitsing telt. De standaard is {{fact sections.divergencePercent}} procent.

## 3. Alleen zichtbare grenzen blijven

Een knip tussen twee stukken blijft alleen staan als de aftakking zelf een sectie is. Een knip die niemand op de kaart kon zien zou een sectie beëindigen zonder reden die je kunt aanwijzen. Keerpunten, lusmonden en plekken waar veel activiteiten beginnen of stoppen zijn de uitzonderingen, want elk is een zichtbare reden om te eindigen. De pagina van de sectie noemt de reden die hij voor elk uiteinde hield, zoals [Een sectie lezen](../../reading-a-section/) beschrijft.

Secties sluiten per constructie op elkaar uit. Achteraf wordt geen overlap verwijderd.

## 4. Draagvlak

Een stuk wordt een sectie als genoeg activiteiten het dekken, en het aantal hangt af van de lengte:

| Lengte | Bezoeken nodig |
|---|---|
| onder {{fact sections.visitTiers.edge1}} m | {{fact sections.visitTiers.visits1}} |
| {{fact sections.visitTiers.edge1}} tot {{fact sections.visitTiers.edge2}} m | {{fact sections.visitTiers.visits2}} |
| {{fact sections.visitTiers.edge2}} tot {{fact sections.visitTiers.edge3}} m | {{fact sections.visitTiers.visits3}} |
| {{fact sections.visitTiers.edge3}} m en meer | {{fact sections.visitTiers.visits4}} |

Een bibliotheek met meer dan {{fact sections.visitTiers.libraryOver}} activiteiten heeft in elke rij {{fact sections.visitTiers.libraryExtra}} bezoek extra nodig. Er is ook een minimale lengte, standaard {{fact sections.minLengthMetres}} meter.

## 5. Geometrie

Het stuk van elke activiteit wordt teruggebracht tot één passage. De detector kiest de medoïde, de activiteit die het dichtst bij alle andere ligt, en trekt de sectie langs de eigen punten van die activiteit. De andere passages worden langs die lijn gemeten voor de betrouwbaarheid en de spreiding van de sectie. Een sectie is altijd grond die iemand echt heeft bereden. Hij is nooit een gemiddelde en nooit aan elkaar genaaid uit meerdere activiteiten.

## 6. Als een lijn verschuift

Een nieuwe activiteit kan de detector een iets andere lijn voor een sectie laten kiezen. Een lijn die tot {{fact sections.sidewaysWaitMetres}} meter opzij schuift, en waarvan de uiteinden minder dan {{fact sections.endWaitMetres}} meter verplaatsen, wordt meteen opnieuw getrokken. Een lijn die verder opzij gaat, of waarvan een uiteinde verder verplaatst, wacht tot {{fact sections.changeConfirmations}} activiteiten achter elkaar hem daar trekken. Een sectie waarvan het gebruik naar een pad naast het oude verhuist, volgt dat pad, maar twee paden op een paar meter van elkaar kunnen niet om de beurt getekend worden. Activiteiten die samen gesynchroniseerd worden tellen elk voor één, dus een bibliotheek die in één keer is gesynchroniseerd eindigt op dezelfde lijn als een die rit voor rit is gesynchroniseerd.

## Eén pool

Standaard worden alle sporten samen gedetecteerd, dus een weg die een loper en een fietser delen draagt de passages van allebei. De sport van de sectie wordt na het knippen uit de passages bepaald.
