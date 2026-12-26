---
title: Mappe offline
description: Cosa conserva il telefono perché una mappa si disegni anche senza connessione, quanto può conservare, e cosa fa quando una tessera non c'è.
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

Veloq disegna le mappe a partire da tessere. Una tessera è un quadratino di mappa, scaricato da un host di tessere. Questa pagina dice quali tessere conserva il telefono e cosa fa senza connessione.

## Cosa viene conservato

Tutte le tessere passano da un unico archivio sul telefono, di due tipi.

- **Le tessere che hai guardato.** Scorri da qualche parte e le sue tessere vengono tenute per la prossima volta.
- **Una base attorno alle tue attività.** Dopo che una sincronizzazione memorizza un tracciato, l'app scarica gli zoom bassi attorno ai posti dove sei stato e li fissa. Una tessera fissata è l'ultima a sparire. Così un telefono che sincronizza e poi perde la connessione ha ancora la mappa del terreno che hai percorso, e una scorsa casuale altrove viene scartata molto prima.

La base è limitata a {{fact maps.groundSeedMb}} MB. I due zoom più bassi del mondo non sono nell'archivio: sono inclusi nell'app, così il mondo disegna comunque le coste alla sua scala più ampia. Non contano nel limite e non vengono mai eliminati.

{{diagram map-tile-answered}}

## Il limite

**{{label settings.tileCacheLimit}}** è il massimo che l'archivio può contenere. Le scelte sono {{fact maps.tileBudgetChoicesMb}} MB, e il valore predefinito è {{fact maps.tileBudgetDefaultMb}} MB. Quando l'archivio è pieno, vanno via per prime le tessere lette meno di recente, e la base fissata va via per ultima. Un telefono con una cifra che l'elenco non offre più passa alla scelta più grande che sta sotto di essa, e uno con una cifra che non è mai stata un limite prende il valore predefinito. La riga mostra quanto del limite è usato.

**{{label settings.tileCacheKeepAreas}}**, sotto il limite, decide se una sincronizzazione scarica la base. È attivo di default. Se lo spegni, non vengono più scaricate tessere di terreno e di altezza. Quelle già conservate restano finché il limite non le elimina. Le tessere di altezza aspettano anche finché il terreno 3D è spento per ogni tipo di attività.

## Cosa non viene conservato

Le immagini satellitari non vengono conservate, quindi offline non ci sono, e né le immagini né le tessere di altezza del 3D hanno una cache propria. Offline, una mappa impostata su Satellite disegna la mappa vettoriale, che l'archivio invece conserva. Vedi [Stili di mappa e copertura satellitare](../map-styles-and-satellite/). Le tessere di altezza vengono scaricate in background attorno alle tue strade, nello stesso archivio. Vedi [Terreno 3D](../terrain-3d/).

La heatmap è a parte. Viene disegnata sul telefono dai tuoi tracciati, non ha bisogno di connessione e ha un suo spazio e un suo interruttore. Vedi [La heatmap](../the-heatmap/).

## Quando una tessera non si trova

Un host di tessere ha le immagini di un paese, e un paese non è un rettangolo, quindi una mappa vicino a un confine può chiedere un terreno che l'host non ha. L'host risponde che quella tessera non esiste. Veloq ricorda la risposta per quella tessera e per tutte quelle sotto di essa, così tornare a scorrere sullo stesso terreno non rifà la richiesta. Si ricorda solo quella risposta: un timeout o un errore del server sono un host che ha un momento storto, e la tessera viene chiesta di nuovo.
