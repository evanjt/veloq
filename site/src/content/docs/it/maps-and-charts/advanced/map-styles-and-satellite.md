---
title: Stili di mappa e copertura satellitare
description: Cosa disegnano Light, Dark, Satellite e Smart, e perché le immagini sono nitide in alcuni paesi e in altri no.
sidebar:
  order: 2
translatedFrom: 3729ae6b43bcf6fe0d99545809063e5859d2c19a
claims:
  - says: The map styles are light, dark and satellite, and the choice may also be Smart; each activity type can override the default.
    proof: src/features/maps/components/mapStyles.ts#MapStyleChoice
  - says: Smart draws imagery only when the phone is online and a regional survey covers the ground, and draws the fallback map everywhere else.
    proof: src/features/maps/lib/drawnMapStyle.ts#drawnMapStyle
  - says: The fallback is the theme's own map unless Light or Dark is chosen, and it is offered only while some choice is Smart.
    proof: src/features/settings/components/MapsSection.tsx#MapsSection
  - says: Satellite imagery is never kept on the phone, so a Satellite choice offline draws the theme's map.
    proof: src/features/maps/lib/drawnMapStyle.ts#drawnMapStyle
  - says: Imagery is asked of regional providers first, each answering only the tiles inside its own boxes and zoom range, and a global layer with no box answers everywhere.
    proof: modules/veloqrs/rust/veloqrs/src/basemap/composite.rs#candidates
  - says: Imagery counts as sharp where any regional provider's box shares ground with the map, and the global layer does not count.
    proof: modules/veloqrs/rust/veloqrs/src/basemap/composite.rs#imagery_sharp
  - says: The global layer loses detail past tile zoom 14.
    proof: modules/veloqrs/rust/veloqrs/src/basemap/composite.rs#SATELLITE_COMPOSITE
  - says: A provider that answers a tile with a known blank picture where it has no imagery is treated as having no tile, and the next provider is asked.
    proof: modules/veloqrs/rust/veloqrs/src/basemap/composite.rs#BlankTile
  - says: A global map settles Smart once, from the ground it first opens on, and does not change style as you pan.
    proof: src/features/maps/hooks/useOpenImagerySharp.ts#useOpenImagerySharp
  - says: The regional providers are national or state aerial surveys, such as swisstopo, IGN, NAIP, and the German Länder, and the global layer is Sentinel-2 cloudless.
    proof: src/features/maps/styles/satelliteSources.ts#SATELLITE_SOURCES
  - says: Each source's credit is shown on the map and in full on the licences screen.
    proof: src/features/maps/lib/mapSourceCredits.ts#MAP_SOURCE_CREDITS
---

In {{label navigation.settings}}, {{label settings.maps}}, **{{label settings.defaultStyle}}** sceglie cosa disegna una mappa: la mappa chiara, la mappa scura, le immagini satellitari oppure **{{label settings.smartSatellite}}**. **{{label settings.customiseByActivity}}** permette a un tipo di attività di usare uno stile diverso, o un'impostazione 3D diversa, da tutti gli altri.

{{walk settings-maps}}

## Cosa disegna ogni stile

Light e Dark sono la mappa vettoriale: strade, acqua ed etichette disegnate sul telefono a partire dalle tessere. {{label settings.satellite}} è fotografia aerea. **{{label settings.smartSatellite}}** le unisce: immagini dove sono nitide, mappa vettoriale dove non lo sono.

## Perché le immagini sono nitide in certi posti

Nessun fornitore ha fotografie nitide di tutto il mondo. Veloq ne interroga diversi.

- **I fornitori regionali** sono rilievi aerei nazionali o statali, come swisstopo per la Svizzera, IGN per la Francia, NAIP per gli Stati Uniti e i rilievi di diversi stati tedeschi e di altri paesi. Ognuno risponde solo per il terreno dentro i propri riquadri e le proprie fasce di zoom, e l'app li elenca in un ordine che dice quale viene disegnato sopra dove due si sovrappongono.
- **Il livello globale** è l'immagine Sentinel-2 cloudless. Risponde ovunque e perde dettaglio oltre lo zoom di tessera 14, quindi da vicino è una sfocatura.

Una tessera viene chiesta al fornitore regionale che copre quel terreno. L'area di un fornitore è un rettangolo posato su un paese che rettangolo non è, quindi vicino a un confine può rispondere con un'immagine che tiene da parte per dire "qui non ci sono immagini". Veloq conosce quelle immagini, le tratta come tessera assente e chiede al fornitore successivo.

## Cosa fa Smart

{{diagram map-picks-satellite}}

Smart vuol dire "immagini solo quando sono nitide". Le immagini vengono disegnate quando il telefono è online e un fornitore regionale copre il terreno mostrato dalla mappa. Altrove viene disegnata la mappa di ripiego, e l'impostazione **{{label settings.smartFallback}}** dice quale: **{{label settings.smartFallbackTheme}}** segue il tema chiaro o scuro dell'app, oppure puoi fissarla su {{label settings.light}} o {{label settings.dark}}. Quell'impostazione compare solo finché qualche scelta è Smart.

La nitidezza si valuta sul terreno che la mappa mostra. La mappa di un'attività valuta il suo percorso. La mappa di tutto lo valuta una volta sola, sul terreno su cui si apre per la prima volta, e tiene la risposta: così lo stile non cambia sotto le dita mentre scorri.

## Satellite offline

Le immagini non vengono mai conservate sul telefono. Offline non c'è nulla da disegnare, quindi una mappa impostata su Satellite disegna invece la mappa vettoriale del tema. La tua scelta resta com'è, e le immagini tornano quando torna la connessione. La mappa vettoriale viene conservata, ed è per questo che è lei a fare da sostituta. Vedi [Mappe offline](../offline-maps/).

## Crediti

Ogni fonte chiede di essere citata. La mappa mostra un breve credito per la fonte che sta disegnando, e la schermata delle licenze ha ogni credito completo con la sua licenza.
