---
title: Dentro un'attività
description: La mappa dietro il pannello, le schede, le carte delle statistiche e da dove viene ogni dato.
sidebar:
  order: 4
translatedFrom: 07b8343571ac2826c4b171c13dbf20924cb44351
claims:
  - says: An activity opens as a map with a sheet that rests at Peek, Half or Full, and as one plain page when it has no track.
    proof: src/features/activity/components/ActivityDetailScreenContent.tsx
  - says: The tabs are Charts always, Exercises for strength, Lengths for pool swims, and Route and Sections for activities with GPS when route matching is on.
    proof: src/features/activity/components/ActivityDetailCard.tsx
  - says: Map layers on an activity holds the style, 3D, colour by gradient, and the heatmap, sections and routes around it.
    proof: src/features/maps/components/DetailMapLayers.tsx
  - says: Colour by gradient uses steps at 2, 5 and 10 percent, not a smooth ramp.
    proof: src/features/maps/lib/divergingStep.ts
  - says: The stat cards are load, power, heart rate, cadence, speed, new ground, energy and conditions, and a card whose stream is already drawn as a lane is left out.
    proof: src/features/activity/lib/statListLayout.ts
  - says: When critical speed moves, the pace card of that run or swim gives the step, as the power card does for an eFTP step.
    proof: src/features/activity/components/stats/useActivityStats.ts
  - says: The sections tab marks a section on the map on the first tap and opens it on the second.
    proof: src/features/activity/components/ActivitySectionsSection.tsx
  - says: A Where it is row at the foot of the first tab names the places that hold the activity, or the one that needs a look, and opens a list of every place with its status, what it gave and what can be done there.
    proof: src/features/activity/components/ActivityPlaces.tsx
  - says: intervals.icu reads as checked on the day its whole list last named the activity, uploaded on the day it read an upload back, and no longer there from the day the activity left its list.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/screens/places.rs#activity_places
  - says: When the activity produced a notification, the charts tab shows, under the stat cards, the notification as it was sent and the figures it was judged on.
    proof: src/features/activity/components/ActivityNotificationClaim.tsx#ActivityNotificationClaim
  - says: The Conditions card's temperature is the weather intervals.icu holds for the activity when it has one, and a device sensor reading names the device sensor instead.
    proof: src/features/activity/components/stats/useActivityStats.ts
---

Tocca una carta nel feed e l'attività si apre.

{{walk tab-feed}}

## La mappa e il pannello

Il tracciato è sulla mappa e sopra c'è un pannello. Il pannello si ferma a tre altezze, **{{label maps.sheetStop.peek}}**, metà e piena, così puoi leggere i numeri e vedere comunque dove sei stato. Trascinalo da una all'altra. Un'attività senza tracciato, una sessione in palestra o un giro sui rulli, è una sola pagina semplice.

{{walk activity-sheet}}

Su un tablet, o in una finestra abbastanza larga, il pannello sta accanto alla mappa invece che sopra.

## I pulsanti della mappa

**{{label maps.layers}}** contiene ciò che la mappa disegna:

- lo stile della mappa, chiaro, scuro o satellite.
- il terreno in 3D.
- **{{label maps.colorByGradient}}**, quando l'attività ha l'altitudine. Colora il tracciato a gradini: piano fino al 2 per cento, poi da 2 a 5, da 5 a 10 e oltre il 10, colori freddi per la discesa e caldi per la salita. <!-- figure: the step edges in maps/lib/divergingStep.ts -->
- la **heatmap**, le **sezioni** e i **percorsi** attorno a questa attività. Tutti e tre partono spenti e Veloq ricorda la tua scelta separatamente per le mappe di attività, sezioni e percorsi.

{{walk activity-layers}}

Accanto ci sono un pulsante per la mappa a schermo intero e una bussola che compare quando ruoti o inclini la mappa. Tocca una sezione o il percorso abbinato sulla mappa e si apre la sua scheda, con il pannello sollevato dall'altezza più bassa.

Lo stile, il 3D o la vista con cui lasci un'attività vengono tenuti per quell'attività. Esci dal 3D dopo aver mosso la vista e l'immagine nel feed viene ridisegnata da lì, con un annulla.

## Le schede

- **{{label activityDetail.tabs.charts}}** c'è sempre. Vedi [leggere i grafici](../reading-the-charts/).
- **Exercises** è la prima scheda per una sessione di forza.
- **Lengths** è per una nuotata in piscina: una tabella per stile e ogni vasca.
- **{{label activityDetail.tabs.route}}** confronta questa attività con le tue altre sullo stesso percorso, oppure dice che non c'è ancora un abbinamento.
- **{{label activityDetail.tabs.sections}}** ha una carta per ogni sezione che l'attività attraversa, ciascuna con un piccolo grafico dei tuoi tempi. La riga in alto conta i record, più veloci e più lenti, poi dice quante sezioni sono cambiate, che nessuna è cambiata, o che sta ancora controllando. Tocca una carta una volta per segnarla sulla mappa e di nuovo per aprirla. Scorrine una via per toglierla da questa attività, con un annulla. Quando la linea di una sezione è stata ritagliata di nuovo o il suo record si è spostato attorno a questa attività, la sua carta lo dice in una riga sotto il grafico. Tocca la riga per aprire la storia di quella sezione alla voce giusta. Sotto le carte, **{{label sectionHistory.changesTitle}}** tiene i cambiamenti senza una carta sopra, come una sezione che nel frattempo non c'è più, con il motivo e il record. Dice dov'era l'attività intorno al cambiamento, mai che l'abbia causato.

Le schede del percorso e delle sezioni compaiono per le attività con GPS, e solo con l'abbinamento dei percorsi attivo. Vedi [percorsi e sezioni](../../routes-and-sections/).

## Perché hai ricevuto una notifica

Un'attività che ha prodotto una notifica mostra, sotto le carte delle statistiche nella scheda dei grafici, **{{label activity.notificationClaim.title}}**. Contiene la notifica così com'è stata inviata e i dati su cui è stata giudicata: il tuo tempo su una sezione contro il tempo da battere, o i watt di un gradino di soglia. Se l'abbinamento del percorso non si era ancora assestato quando la notifica è partita, lo dice. Un'attività che non ne ha prodotta non mostra niente.

## Le carte delle statistiche

Sotto i grafici ci sono carte per carico di allenamento, potenza, frequenza cardiaca, cadenza, velocità o passo, terreno nuovo, energia e condizioni. Una carta compare quando l'attività ha il dato, e se ne omette una quando il suo flusso è già una corsia nel grafico. Tocca una carta per aprire il pannello che sta dietro: il massimo, i dati che stanno accanto e, per la frequenza cardiaca, la frequenza a riposo e la variabilità di quel giorno.

Una corsa o una nuotata che ha spostato la tua velocità critica mostra il passo avanti sulla carta del passo, al posto del massimo: **{{label statsScreen.criticalSpeed}}**, il passo raggiunto e i secondi di cui si è mosso. Il gradino dell'eFTP di un'attività in bici compare allo stesso modo sulla carta della potenza. Un gradino che lascia invariato il passo stampato non viene mostrato. Un calo si mostra com'è.

Alcune dicono da dove arrivano:

- **Needs intervals.icu** sta dove ci sarebbero il recupero della frequenza cardiaca, lo sforzo o il meteo, per un'attività che intervals.icu non ha fornito.
- **Terreno nuovo** è la quota dei quadrati di mappa toccati che nessuna attività precedente aveva. Vedi [terreno nuovo](../../maps-and-charts/advanced/new-ground/).
- **{{label activity.stats.conditions}}** dà la temperatura dal meteo che intervals.icu tiene per l'attività, e la carta nomina intervals.icu. Una lettura di sensore è del tuo dispositivo, e la carta la chiama **{{label activity.stats.deviceSensor}}**.

## Dove si trova

In fondo alla prima scheda, i grafici o gli esercizi di una sessione di pesi, c'è una riga: **{{label activity.places.title}}**. Dice **{{label activity.places.thisPhone}}** e ogni servizio che tiene l'attività, oppure l'unica cosa che merita uno sguardo, come **{{label activity.places.status.notUploaded}}**. Toccala per la storia completa.

L'elenco ha una riga per luogo, e ogni luogo rivendica solo ciò che Veloq ha visto:

- **{{label activity.places.onThisPhone}}** è la tua libreria. Dice quando il file originale è conservato e quando Veloq ha registrato lui stesso l'attività.
- **intervals.icu** risulta controllato il giorno in cui il suo elenco completo ha nominato l'attività l'ultima volta, caricato il giorno in cui Veloq ha riletto un caricamento, o non più presente dal giorno in cui l'attività è uscita dall'elenco. Una copia sotto un altro account non dice nulla sull'adesso.
- **Garmin** è letto il giorno in cui Veloq l'ha letto. Un'attività che intervals.icu ha preso da Garmin dice di venire da Garmin, che non è la stessa cosa che essere su Garmin oggi.
- **Health Connect**, **Apple Health** e **{{label activity.places.files}}** dicono quando sono stati letti.

Sotto ogni luogo c'è ciò che ha dato, come la mappa, i grafici, i giri o le serie. Un luogo che non ha dato niente non riceve il merito di niente, quindi la frequenza cardiaca è nominata solo quando ne è stata registrata una fonte.

Dall'elenco puoi aprire l'attività su intervals.icu, caricare o riprovare una registrazione fatta da Veloq, collegare Garmin o scollegare una sessione di pesi.

Se una parte di un'attività non si è potuta leggere, un avviso dice quale, il tracciato o i flussi.

## Un'attività che non puoi aprire

Un'attività rimossa apre una pagina con il suo nome, lo sport, il giorno, la distanza e il giorno in cui è sparita. Dice il perché quando lo sa: è uscita da intervals.icu, è stata eliminata nell'app salute da cui veniva, oppure l'hai rimossa tu in Veloq. Non c'è un riprova, perché non resta niente da scaricare.

Se i dettagli salvati di un'attività sono danneggiati e non resta nessuna copia da cui ricostruirli, la pagina lo dice, con il giorno in cui Veloq se n'è accorto. Veloq prova prima le sue copie, quindi lo vedi solo quando sono finite.
