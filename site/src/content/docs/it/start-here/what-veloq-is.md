---
title: Cos'è Veloq
description: Cosa fa Veloq con le tue attività, cosa conserva e dove lo conserva.
sidebar:
  order: 1
translatedFrom: e2fd32820cba1e6ac70bc6ffe2fe224abffdfe19
claims:
  - says: The library is one database file in the app's own storage, and no Veloq server holds training data.
    proof: src/shared/native/engine.ts
  - says: The only Veloq server pieces are a sign-in relay at auth.veloq.fit and push device tokens.
    proof: src/features/auth/constants.ts#OAUTH
  - says: Sections and routes are found on the phone from tracks already in the library.
    proof: modules/veloqrs/rust/tracematch/src/sections/mod.rs
  - says: The app runs on Android and iOS at or above the stated versions.
    proof: app.json
---

Veloq legge le tue attività e te le mostra con più dettaglio del posto da cui arrivano. Le disegna su una mappa, conta il tempo in ogni zona e si accorge delle strade e delle salite a cui continui a tornare. Carico, fitness, fatica e forma arrivano da intervals.icu, quindi senza un account intervals.icu non vengono mostrati.

È costruito attorno a un'idea: i numeri sono tuoi, e vivono sul tuo telefono.

## Cosa conserva

Tutto finisce in una **libreria**, un unico file di database dentro lo spazio dell'app. Attività, benessere, sezioni, impostazioni e i calcoli fatti su di essi sono tutti lì. Non c'è un account Veloq e nessun server Veloq che tenga i tuoi allenamenti. Due piccoli pezzi sono ospitati: il relay che completa un accesso a intervals.icu (tiene il segreto dell'app, non i tuoi dati) e i token push che permettono alle notifiche di trovare il tuo telefono.

Anche sezioni e percorsi vengono calcolati sul telefono, a partire dai tracciati che hai già. Vedi [percorsi e sezioni](../../routes-and-sections/).

## Da dove arrivano le attività

Una libreria si può riempire da più di un posto, e nessuno è obbligatorio:

- **intervals.icu**, la fonte più ricca. Veloq non è affiliato a intervals.icu. Porta il calendario pianificato, il tuo profilo e le sue cifre.
- **Una chiave Garmin**, per le attività Garmin senza un account intervals.icu.
- **File** che importi: FIT, GPX, TCX ed esportazioni di interi account.
- **Health Connect** o **Apple Health**, dove il telefono li offre.
- **Registrare** un'attività in Veloq stesso.

La pagina successiva, [modi per entrare](../ways-in/), ti accompagna tra le scelte.

## Cosa serve

Veloq gira su Android {{fact os.androidMin}} e successivi, e su iOS {{fact os.iosMin}} e successivi.

## Cosa leggere dopo

Se vuoi dare un'occhiata prima di buttarti, prova [la demo](../the-demo/). Se sai già cosa vuoi, vai a [modi per entrare](../ways-in/).
