---
title: Offline kaarten
description: "Wat de telefoon bewaart zodat een kaart ook zonder verbinding tekent, hoeveel hij mag bewaren en wat hij doet als een tegel er niet is."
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

Veloq tekent zijn kaarten uit tegels. Een tegel is een klein vierkant van de kaart, opgehaald bij een tegelhost. Deze pagina zegt welke tegels de telefoon bewaart en wat hij zonder verbinding doet.

## Wat wordt bewaard

Alle kaarttegels gaan door één opslag op de telefoon, in twee soorten.

- **Tegels die je hebt bekeken.** Schuif ergens naartoe en de tegels worden bewaard voor de volgende keer.
- **Een basis rond je eigen activiteiten.** Nadat een sync een track opslaat, haalt de app de lage zoomniveaus op rond waar je activiteiten zijn geweest en zet ze vast. Een vastgezette tegel gaat als laatste weg. Een telefoon die synct en daarna zijn verbinding verliest, heeft dus nog een kaart van de grond waar je hebt gefietst, en een losse blik ergens anders is veel eerder weg.

De basis is begrensd op {{fact maps.groundSeedMb}} MB. De twee laagste zoomniveaus van de wereld zitten helemaal niet in de opslag: ze zitten in de app zelf, dus de wereld tekent op zijn breedst nog steeds kustlijnen. Ze tellen niet mee voor de limiet en worden nooit verwijderd.

{{diagram map-tile-answered}}

## De limiet

**{{label settings.tileCacheLimit}}** is het meeste dat de opslag mag bevatten. De keuzes zijn {{fact maps.tileBudgetChoicesMb}} MB en de standaard is {{fact maps.tileBudgetDefaultMb}} MB. Als de opslag vol is, gaan de tegels die het langst geleden zijn gelezen eerst weg en de vastgezette basis als laatste. Een telefoon met een waarde die de lijst niet meer aanbiedt, gaat naar de grootste keuze op of onder die waarde. Staat er een waarde die nooit een limiet was, dan wordt het de standaard. De rij toont hoeveel van de limiet in gebruik is.

**{{label settings.tileCacheKeepAreas}}**, onder de limiet, bepaalt of een sync de basis überhaupt ophaalt. Standaard staat dat aan. Uitzetten stopt het ophalen van nieuwe grond- en hoogtetegels. Tegels die al bewaard zijn blijven staan tot de limiet ze verwijdert. De hoogtetegels wachten ook zolang 3D-terrein voor elk activiteitstype uit staat.

## Wat niet wordt bewaard

Satellietbeelden worden niet bewaard, dus ze zijn er offline niet, en noch de beelden noch de 3D-hoogtetegels hebben een eigen cache. Offline tekent een kaart op Satelliet de vectorkaart, die de opslag wel bewaart. Zie [Kaartstijlen en satellietdekking](../map-styles-and-satellite/). De 3D-hoogtetegels worden op de achtergrond opgehaald rond je eigen wegen, in dezelfde opslag. Zie [3D-terrein](../terrain-3d/).

De heatmap staat los. Hij wordt op de telefoon getekend uit je tracks, heeft geen verbinding nodig en heeft zijn eigen opslag en zijn eigen schakelaar. Zie [De heatmap](../the-heatmap/).

## Als een tegel er niet is

Een tegelhost heeft beelden voor een land, en een land is geen rechthoek. Een kaart bij een grens kan dus grond vragen waarvoor de host niets heeft. De host antwoordt dat hij die tegel niet heeft. Veloq onthoudt dat antwoord voor die tegel en voor elke tegel eronder, dus terugschuiven over dezelfde grond vraagt niet opnieuw. Alleen dat antwoord wordt onthouden. Een time-out of een serverfout is een host met een slecht moment, en de tegel wordt opnieuw gevraagd.
