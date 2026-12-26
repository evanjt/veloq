---
title: La mappa
description: Tutte le attività su un'unica mappa, i suoi filtri e livelli, cosa fa un tocco e cosa passa sotto un punto.
sidebar:
  order: 7
translatedFrom: 98065b794518dc79b050e7c25e3d4f309326e82b
claims:
  - says: The Map tab draws a dot per activity in the sport's colour, clusters dots when they are close, fades them over a year, and draws tracks from zoom 11.
    proof: src/features/maps/lib/regionalMapLayerSpecs.ts
  - says: The map's filters are sport chips, a period, date, distance, duration and climb sliders, and a name search that lists five at most.
    proof: src/features/maps/lib/mapPeriod.ts
  - says: Map layers turns on 3D, Activities, Sections, Heatmap and Routes, and holds fit all activities.
    proof: src/features/maps/components/MapLayersMenu.tsx
  - says: Sections appear on their own from zoom 13 and go below zoom 11 until you switch them yourself.
    proof: src/features/maps/hooks/useSectionAutoToggle.ts
  - says: With the heatmap on, tapping bare map from zoom 11 lists the activities under the tap, grouped by route and section.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/under_point.rs
  - says: At most 500 activities are listed under a tap and 100 tracks are drawn.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/under_point.rs
  - says: The raised filters' Apply to heatmap switch decides whether the filter also narrows the heatmap and what a tap under it lists.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/tiles/kept.rs
---

La scheda **{{label navigation.map}}** mostra tutte le tue attività su un'unica mappa.

{{walk tab-map}}

## Cosa vedi

Ogni attività è un punto nel colore del suo sport, quindi un giro a piedi e un giro in bici hanno un aspetto diverso. I punti vicini si raggruppano in uno solo con un conteggio. Un punto sbiadisce con l'età, dal colore pieno per uno recente a circa un terzo per uno vecchio di un anno o più. Ingrandisci fino alla larghezza di una città e vengono disegnati i tracciati. La mappa si apre su tutto il periodo e dove l'avevi lasciata.

## Filtri

Il pannello in basso ha due altezze. Abbassato, mostra i chip degli sport con i conteggi, il periodo e una riga di conteggio. Alzato, con **{{label mapScreen.showFilters}}**, aggiunge una ricerca per nome e cursori per data, distanza, durata e dislivello. Un cursore sposta il filtro quando lasci la maniglia. **{{label mapScreen.applyFilterToHeatmap}}** decide se il filtro restringe anche la heatmap. Attivo, la heatmap mostra solo le attività che il filtro tiene. Disattivo, la heatmap mostra l'intera libreria mentre i punti e i tracciati seguono comunque il filtro. L'interruttore è attenuato, con il motivo, mentre la heatmap è spenta in Settings o nascosta in **{{label maps.layers}}**.

Con il riconoscimento dei percorsi attivo e un percorso o una sezione in libreria, la riga del periodo finisce con **{{label settings.routesAndSections}}**, che apre l'elenco dei percorsi.

- **Periodo:** tutto il periodo, quest'anno, sei mesi, tre mesi, un mese, una settimana.
- **Data:** un intervallo di giorni a tua scelta, che il pulsante del periodo poi nomina. Scegliere di nuovo un periodo lo sostituisce.
- **Distanza e durata:** un estremo basso e uno alto, che coprono dal più corto al più lungo degli sport scelti. La distanza è in miglia con le unità imperiali.
- **Dislivello:** il pulsante Climb offre Total e Per km (Per mile con le unità imperiali) su un'unica barra, come nel feed, e i due si combinano. Un'attività senza dislivello, o sotto il chilometro per Per km, viene esclusa finché la barra è impostata. Il pannello abbassato nomina un dislivello impostato e lo azzera insieme agli altri filtri nascosti. Il pulsante non c'è quando nessuna attività ha un dislivello.
- **Nome:** al massimo cinque risultati. Sceglierne uno sposta la mappa lì e apre il suo popup.

La riga del conteggio si legge come "40 activities · 38 on the map". Toccala per vedere quante non hanno GPS e quante sono ancora in download. <!-- figure: an example of the count line, not a stored figure -->

## Livelli

**{{label maps.layers}}** si apre con Light, Dark e Satellite affiancati, e un tocco imposta lo stile di mappa che vuoi. Satellite è in grigio offline. Sotto attiva o disattiva il terreno 3D, Activities, Sections, Heatmap e Routes, ognuno con una legenda di cosa significano i suoi colori. Contiene anche **{{label maps.fitAll}}**. I percorsi partono spenti. Attività, heatmap e percorsi vengono ricordati da una visita all'altra. Sezioni e 3D no.

{{walk map-layers}}

Le sezioni si accendono da sole quando ingrandisci e si spengono quando rimpicciolisci, finché non le gestisci tu. Richiedono che il riconoscimento dei percorsi sia attivo.

Gli altri pulsanti rotondi ti portano una volta dove sei e raddrizzano una mappa ruotata. Il terreno 3D inclina la mappa che stai guardando.

## Toccare la mappa

- Un gruppo ingrandisce su ciò che contiene.
- I punti nello stesso posto si aprono a ventaglio.
- Un'attività, una sezione o un percorso apre un popup. Quando sotto il tocco ci sono più sezioni, ti viene chiesto quale.

## Cosa passa sotto un punto

Con la heatmap attiva, tocca la mappa libera una volta ingrandita abbastanza perché i tracciati vengano disegnati, e Veloq elenca cosa è passato da lì. Il pannello ha come titolo **{{label mapScreen.underPoint}}** e raggruppa le attività per percorso, per sezione e "not in a route". Con due tipi di gruppo, un filtro ne sceglie uno. Scegli un gruppo e i suoi tracciati vengono disegnati, e una freccia apre il percorso o la sezione.

Il pannello elenca al massimo 500 attività e disegna al massimo 100 tracciati, e dice "of" quando ne ha disegnati meno di quelli trovati. Il punto del tocco conta con un po' di margine intorno, quindi un tocco a fianco della strada trova comunque la strada. <!-- figure: the limits in persistence/under_point.rs -->

## La heatmap

Accendila dai livelli, oppure spegnila ed elimina le sue tessere in Settings, Maps. Viene disegnata sul tuo telefono dai tuoi tracciati. Come, e cosa significano i colori, sta in [la heatmap](../../maps-and-charts/advanced/the-heatmap/). Stili di mappa, satellite e 3D sono in [stili di mappa e copertura satellitare](../../maps-and-charts/advanced/map-styles-and-satellite/) e [terreno 3D](../../maps-and-charts/advanced/terrain-3d/). Le mappe che hai guardato restano disponibili offline: [mappe offline](../../maps-and-charts/advanced/offline-maps/).
