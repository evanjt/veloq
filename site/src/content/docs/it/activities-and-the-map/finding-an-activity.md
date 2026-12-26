---
title: Trovare un'attività
description: Cercare per nome, restringere per data, distanza, durata, dislivello, sport ed etichetta, e cosa fare quando non corrisponde nulla.
sidebar:
  order: 3
translatedFrom: 98706ba3a5851cab3d259b452791e20069641b3a
claims:
  - says: The search field looks through the whole library on the phone, matching the name or the sport, ignoring case, accents and surrounding spaces.
    proof: src/features/activity/lib/feedFilter.ts
  - says: The filter panel has Last 90 days, This year and Last year presets, and bars for date, distance, duration and climb.
    proof: src/features/activity/components/FeedFilterPanel.tsx
  - says: A bar with both handles on its ends is no filter.
    proof: src/features/activity/lib/feedFilter.ts
  - says: Filters of different kinds all have to hold, and chips of one kind are alternatives.
    proof: src/features/activity/lib/feedFilter.ts
  - says: When the phone's list runs out and a name or dates are set, the feed offers a search of intervals.icu.
    proof: src/features/activity/lib/remoteSearch.ts
---

Tocca il campo di ricerca in cima al feed: apre i filtri e accetta un nome. Entrambi lavorano su tutta la libreria del tuo telefono, non solo sulla parte che hai scorso.

{{walk tab-feed}}

## Ricerca

Il campo cerca nel nome di un'attività o nel suo sport. Maiuscole, accenti e spazi in più non contano, quindi le maiuscole trovano comunque un nome in minuscolo. Conta anche lo sport: cercando il tipo nuoto in acque libere trovi i nuoti. Quando il campo prende il focus si aprono i filtri. Se confermi un nome, i filtri si chiudono e il nome resta come chip, e chiudendo la ricerca il nome si cancella e i filtri si chiudono.

## Filtri

Finché è aperto, il pannello resta fissato sopra la lista.

{{walk feed-filter-panel}}

- **Chip degli sport**, come ride, run, water, foot e strength.
- **Quattro pulsanti**, Date, Distance, Duration e Climb, due per due su un telefono. Premendone uno compare la sua barra sotto e si nasconde l'altra, e premendolo di nuovo la barra si nasconde. Un pulsante il cui filtro è attivo è evidenziato. Ogni barra ha due maniglie: lasciale entrambe agli estremi e non filtra nulla. La barra della data ha preimpostazioni per gli ultimi 90 giorni, quest'anno e l'anno scorso.
- **Climb** offre la scelta tra Total e Per km (Per mile con le unità imperiali) su un'unica barra. Total sono i metri saliti in tutto. Per km divide il dislivello per la distanza in chilometri, quindi un'attività più corta di un chilometro, o senza distanza o senza dislivello, non ha il valore e resta esclusa finché il filtro è attivo. Si possono impostare entrambi e si combinano. Il pulsante non c'è se nessuna attività della libreria ha un dislivello, e la ricerca nel tuo account intervals.icu non è offerta mentre è impostato un intervallo di dislivello.
- **Chip delle etichette**, le più usate per prime. Per sapere da dove arrivano le etichette vedi [modificare un'attività](../editing-an-activity/).

Filtri di tipo diverso si sommano: una corsa, e oltre dieci chilometri, e l'anno scorso. I chip dello stesso tipo sono alternative: con due sport scelti vedi l'uno o l'altro.

A pannello chiuso, ogni filtro attivo compare come chip che puoi rimuovere, con il conteggio di quante attività corrispondono.

## Non è stato trovato nulla

Il feed ti dice quali filtri stava usando e offre **{{label common.clearFilters}}**.

## Quando il telefono non ce l'ha

Se la lista è finita e hai scritto un nome o impostato un intervallo di date, compare **{{label feed.remote.offer}}**. Interroga intervals.icu, mostra quello che trova sotto un titolo a parte e, toccandone una, la scarica e la apre. Serve un account intervals.icu collegato. intervals.icu limita quanti risultati restituisce una ricerca per nome e l'app te lo dice quando succede.

La mappa ha i suoi filtri, descritti in [la mappa](../the-map/).
