---
title: Terreno nuovo
description: Cosa conta la cifra del terreno nuovo di un'attività, perché si misura in tessere e non in distanza, e quando cambia.
sidebar:
  order: 6
translatedFrom: 1c8b38f485699629da8f6ab396140be3a2113abc
claims:
  - says: An activity's ground is the set of map tiles at one fixed zoom that its track touches, including the tiles a segment crosses.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/new_ground.rs
  - says: New ground is the share of those tiles that no earlier activity touched, with activities taken in the order they started.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/new_ground.rs#Covered
  - says: An activity with a stored track that cannot be read, or holds no valid point, has no fraction and adds nothing to the ground later activities are compared against.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/new_ground.rs#Novelty
  - says: The figures are rewritten whole, since an activity's value depends on every activity before it, and removing an activity clears and recomputes them.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/new_ground.rs
  - says: The activity's stats card shows the share, the tiles touched and the tiles not touched before, with the share rounded down to a whole number.
    proof: src/features/activity/components/stats/useActivityStats.ts
---

Un'attività può dirti quanta parte del suo terreno era nuova: la quota dei posti dove sei passato che nessuna attività precedente aveva toccato.

{{diagram new-ground-measured}}

## Tessere, non strade

Il terreno non si misura in metri di strada nuova. La mappa è tagliata in una griglia fissa di tessere allo zoom {{fact maps.newGroundZoom}}, e il terreno di un'attività è l'insieme delle tessere che il suo tracciato tocca, comprese quelle che la linea attraversa soltanto. Il terreno nuovo è la quota di queste tessere che nessuna attività precedente ha toccato.

L'app lo dice accanto alla cifra: "{{label activity.explanations.newGround}}"

Dato che la griglia è fissa, è il bordo delle tessere a decidere se due strade vicine ne condividono una. Due vie parallele possono cadere nella stessa tessera, e allora la seconda non conta come nuova. Una via sola può stare a cavallo di un bordo e toccarne due. La cifra misura la copertura rispetto alla griglia, e dice solo questo.

## L'ordine conta

Le attività si prendono nell'ordine in cui sono iniziate. La prima è tutta nuova, e ogni attività successiva si confronta con tutto ciò che c'era prima. Quindi la cifra di un'attività dipende da tutta la tua libreria precedente e non solo dall'attività stessa, e le cifre vengono ricalcolate per intero ogni volta che la libreria cambia.

Rimuovere un'attività le azzera e si ricomincia, perché il terreno coperto solo da quell'attività è nuovo per quelle che vengono dopo.

## Cosa mostra la scheda

Le statistiche dell'attività mostrano **{{label activity.stats.newGround}}** come percentuale, arrotondata per difetto, con **{{label activity.stats.newGroundTiles}}** e **{{label activity.stats.newGroundNewTiles}}** sotto.

{{walk activity-new-ground}}

Un'attività senza tracciato memorizzato non ha cifra. Nemmeno ce l'ha una il cui tracciato non si può leggere o non contiene nessun punto valido, e non aggiunge nulla al terreno con cui vengono confrontate le attività successive.
