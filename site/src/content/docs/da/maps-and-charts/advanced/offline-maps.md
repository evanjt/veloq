---
title: Offlinekort
description: Hvad telefonen gemmer, så et kort stadig tegnes uden forbindelse, hvor meget den må gemme, og hvad den gør, når en flise mangler.
sidebar:
  order: 4
translatedFrom: a75667e8a9a4b91f948628acf2616242d38b4538
claims:
  - says: Every map tile goes through one tile store on the phone, which can size it, evict from it and pre-seed it.
    proof: modules/veloqrs/rust/veloqrs/src/basemap/mod.rs
  - says: The store holds ordinary tiles as they are browsed and a pinned base fetched around where your activities are, and a full store drops the least recently read ordinary tiles first.
    proof: modules/veloqrs/rust/veloqrs/src/basemap/store.rs#put_inner
  - says: The pinned base is the low zooms around the bounds of your own activities, fetched after a sync stores a track, and costs at most the ground budget.
    proof: modules/veloqrs/rust/veloqrs/src/basemap/preseed.rs#GROUND_BUDGET_BYTES
  - says: The switch that keeps the base is on until turned off, and with it off, or with 3D terrain off for every activity type, a sync fetches no ground or height tiles.
    proof: modules/veloqrs/rust/veloqrs/src/basemap/preseed.rs#allowed_passes
  - says: The two lowest zooms of the world are carried inside the app, outside the store, its limit and its eviction.
    proof: modules/veloqrs/rust/veloqrs/src/basemap/bundled.rs
  - says: The tile limit has a short list of choices and an installed value off the list is moved to the nearest choice at or below it.
    proof: src/features/maps/lib/tileCacheBudget.ts#clampTileCacheBudgetMb
  - says: A tile host that answered 404 for a tile is not asked again for that tile or any under it, and a timeout or a server error is asked again.
    proof: modules/veloqrs/rust/veloqrs/src/basemap/notfound.rs
  - says: Satellite imagery and the 3D height tiles are not kept in caches of their own; offline the map falls back to the vector basemap.
    proof: src/features/maps/lib/tileCacheBudget.ts#LEGACY_SATELLITE_CACHE
  - says: Heatmap tiles are drawn from your tracks and kept apart from the map tile store.
    proof: src/features/maps/lib/heatmapTiles.ts
---

Veloq tegner sine kort ud fra fliser. En flise er et lille kvadrat af kortet, hentet fra en flisevært. Denne side siger, hvilke fliser telefonen gemmer, og hvad den gør uden forbindelse.

## Hvad der bliver gemt

Alle kortfliser går gennem ét lager på telefonen, i to slags.

- **Fliser, du har kigget på.** Panorér hen et sted, og dets fliser bliver gemt til næste gang.
- **En base omkring dine egne aktiviteter.** Når en synkronisering har gemt et spor, henter appen de lave zoomniveauer omkring de steder, dine aktiviteter har været, og fastgør dem. En fastgjort flise er den sidste, der forsvinder. En telefon, der synkroniserer og så mister forbindelsen, har altså stadig et kort over det område, du har kørt i, og en tilfældig panorering et andet sted bliver droppet længe før.

Basen er begrænset til {{fact maps.groundSeedMb}} MB. De to laveste zoomniveauer af verden ligger slet ikke i lageret: de følger med inde i appen, så verden stadig tegner kystlinjer i sin bredeste udgave. De tælles ikke med i grænsen og fjernes aldrig.

{{diagram map-tile-answered}}

## Grænsen

**{{label settings.tileCacheLimit}}** er det mest, lageret må rumme. Valgene er {{fact maps.tileBudgetChoicesMb}} MB, og standarden er {{fact maps.tileBudgetDefaultMb}} MB. Når lageret er fuldt, går de fliser, der blev læst for længst tid siden, først, og den fastgjorte base går sidst. En telefon med et tal, listen ikke længere tilbyder, flyttes til det største valg på eller under det, og en med et tal, der aldrig var en grænse, får standarden. Rækken viser, hvor meget af grænsen der er brugt.

**{{label settings.tileCacheKeepAreas}}** under grænsen afgør, om en synkronisering overhovedet henter basen. Den er slået til som standard. Slår du den fra, stopper nye hentninger af terræn- og højdefliser. Fliser, der allerede er gemt, bliver, indtil grænsen fjerner dem. Højdefliserne venter også, mens 3D-terræn er slået fra for alle aktivitetstyper.

## Hvad der ikke bliver gemt

Satellitbilleder bliver ikke gemt, så de er der ikke uden forbindelse, og hverken billederne eller 3D-højdefliser har et eget cachelager. Uden forbindelse tegner et kort sat til Satellit vektorkortet, som lageret gemmer. Se [Kortstile og satellitdækning](../map-styles-and-satellite/). 3D-højdefliserne hentes i baggrunden omkring dine egne veje ind i det samme lager. Se [3D-terræn](../terrain-3d/).

Heatmappet er adskilt. Det tegnes på telefonen ud fra dine spor, kræver ingen forbindelse og har sit eget lager og sin egen kontakt. Se [Heatmappet](../the-heatmap/).

## Når en flise ikke kan fås

En flisevært har billeder for et land, og et land er ikke et rektangel, så et kort tæt på en grænse kan bede om områder, værten ikke har noget for. Værten svarer, at den ikke har en sådan flise. Veloq husker det svar for den flise og for hver flise under den, så en panorering tilbage over det samme område ikke spørger igen. Kun det svar huskes: en timeout eller en serverfejl er en vært, der har et dårligt øjeblik, og der spørges efter flisen igen.
