---
title: Cosa funziona senza intervals.icu
description: Cosa può fare ogni modo di accedere, e cosa richiede un account intervals.icu.
sidebar:
  order: 3
translatedFrom: 062380e143bee7311faf881a1c2b60d69dbbc629
claims:
  - says: Each way of signing in is one of intervals.icu with OAuth, intervals.icu with an API key, a Garmin key, imported files alone, or the demo.
    proof: src/shared/app/source/index.ts#SOURCES
  - says: Only the intervals.icu sign-ins have pages of their own to send you to.
    proof: src/shared/app/source/index.ts#links
  - says: A push token is registered only with an OAuth sign-in, since the server proves the athlete with an OAuth token alone.
    proof: src/shared/app/source/index.ts#remotePush
  - says: The phone announces an activity that arrives without your action where a source delivers activities in the background, which is an intervals.icu push or a Garmin pull.
    proof: src/shared/app/source/index.ts#localNotify
  - says: An OAuth grant carries scopes, so writing needs a write scope it may lack.
    proof: src/shared/app/source/index.ts#scoped
  - says: A new recording stays on the device when no credential that can upload is held, when the grant has no write permission, or when you turned automatic upload off.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/recording_destination.rs#FfiKeptReason
  - says: Soreness, fatigue, stress, mood and motivation come from intervals.icu alone, and fitness, fatigue, form and eFTP come from intervals.icu alone, blank without it.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/wellness_resolve.rs#PRECEDENCE
  - says: A library of imported files has no account, no credential and no connector.
    proof: src/shared/app/source/index.ts#files
---

Per usare Veloq non ti serve un account intervals.icu. La libreria sta sul telefono, e può riempirla una chiave Garmin, dei file di attività, le attività che registri o l'archivio salute del telefono. Senza un account cambia ciò che l'account faceva per te.

## Cosa può fare ogni accesso

| | Apre le sue pagine | Notifiche push | Attività annunciate all'arrivo | Scrivere richiede un permesso |
|---|---|---|---|---|
| {{label settings.authOAuth}} | {{fact sources.oauth.sitePages}} | {{fact sources.oauth.remotePush}} | {{fact sources.oauth.localNotify}} | {{fact sources.oauth.scoped}} |
| {{label settings.authApiKey}} | {{fact sources.apiKey.sitePages}} | {{fact sources.apiKey.remotePush}} | {{fact sources.apiKey.localNotify}} | {{fact sources.apiKey.scoped}} |
| {{label settings.authGarmin}} | {{fact sources.garmin.sitePages}} | {{fact sources.garmin.remotePush}} | {{fact sources.garmin.localNotify}} | {{fact sources.garmin.scoped}} |
| {{label filesSource.authLabel}} | {{fact sources.files.sitePages}} | {{fact sources.files.remotePush}} | {{fact sources.files.localNotify}} | {{fact sources.files.scoped}} |
| {{label settings.authDemo}} | {{fact sources.demo.sitePages}} | {{fact sources.demo.remotePush}} | {{fact sources.demo.localNotify}} | {{fact sources.demo.scoped}} |

La tabella viene letta dal codice quando questo sito viene costruito.

Ogni fonte che hai è una riga nella pagina dell'account. Una chiave Garmin da sola si presenta così, con gli altri accessi ancora da aggiungere:

{{gallery sources-list added-source}}

## Garmin e intervals.icu insieme

Possono essere collegati entrambi, dalla prima schermata con **{{label login.startBoth}}** oppure più tardi dal connettore Garmin. La chiave Garmin viene aggiunta accanto all'accesso intervals.icu e non lo sostituisce mai. Da quale fonte si prova ogni tipo di cifra, e in che ordine, sta in [quale cifra vince](../which-figure-wins/).

Con entrambi collegati, il push di intervals.icu è l'avviso, e il download da Garmin riempie le attività che non sono ancora arrivate. La prima schermata elenca cosa porta ogni inizio.

## Cosa significa

- **Pagine.** Solo i due accessi intervals.icu hanno un sito proprio a cui mandarti. Una chiave Garmin, i file e la demo non ne hanno.
- **Push.** Le notifiche push richiedono un accesso OAuth, perché il server dimostra chi sei solo con un token OAuth. Una chiave API non può registrarne una.
- **Attività annunciate.** Dove una fonte consegna le attività in background, è il telefono stesso ad annunciarne una nuova. Questo vale per un push di intervals.icu, che un accesso OAuth ha e una chiave API no, oppure per un download da Garmin. Non serve nessun token.
- **Scrittura.** Un accesso OAuth ha dei permessi, quindi inviare un'attività richiede un permesso di scrittura che potresti non aver concesso.

## Registrare senza un account

Un'attività che registri viene salvata sul telefono qualunque accesso tu abbia usato. Va a intervals.icu solo se c'è una credenziale che può caricare, il permesso concesso consente di scrivere e il caricamento automatico è attivo. Altrimenti resta sul dispositivo. Come i caricamenti ritentano è in [come funziona la sincronizzazione](../how-sync-works/).

## Cifre

Senza intervals.icu, carico, fitness, fatica, forma, ramp rate ed eFTP restano vuoti. Vedi [quale cifra vince](../which-figure-wins/). I cinque valori di autovalutazione (dolori muscolari, fatica, stress, umore e motivazione) non hanno altra fonte, quindi un giorno non ne mostra nessuno. [Di chi è il numero](../../../fitness/whose-number-it-is/) elenca cosa mostra comunque una libreria senza intervals.icu.

## Cosa resta uguale

Percorsi e sezioni, la mappa e i grafici si calcolano sul telefono dalle attività nella libreria, quindi non dipendono da dove sono arrivate le attività.
