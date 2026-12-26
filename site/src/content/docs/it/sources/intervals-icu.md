---
title: intervals.icu
description: Cosa porta l'accesso con intervals.icu, come resta aggiornato e OAuth contro una chiave API.
sidebar:
  order: 2
translatedFrom: 5aa0b1cb49b90b1ed872cd2b92d8c773fcaef1ba
claims:
  - says: The intervals.icu source brings activities, wellness, fitness and form, the training calendar, and profile and zones.
    proof: src/features/settings/components/SourcesList.tsx#BRINGS_NOUNS
  - says: Signing in with intervals.icu asks for read access to activities, wellness, the calendar and settings, and asks for write access to activities when the first recording wants to upload, and for write access to the calendar when Keep my plan in step is turned on.
    proof: src/features/auth/constants.ts
  - says: Keeping the plan in step sends your own entries to the intervals.icu calendar only when its switch is on, and is described on its own page.
    proof: src/features/settings/components/PlanExchangeGroup.tsx
  - says: An API key is checked with intervals.icu before it is kept.
    proof: src/features/auth/hooks/useApiKeyLogin.ts
  - says: Push notifications are available with an OAuth sign-in and not with an API key.
    proof: src/shared/app/source/index.ts#remotePush
  - says: A signed-in intervals.icu source shows a button to use an API key, or to sign in with intervals.icu instead, from its own page.
    proof: src/features/settings/components/SourcesList.tsx#useIntervalsKeySwitch
  - says: Fitness, fatigue, form and eFTP come from intervals.icu alone and stay blank without it.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/wellness_resolve.rs#PRECEDENCE
  - says: Removing an OAuth intervals.icu source also ends Veloq's access at intervals.icu, for every phone using the account.
    proof: src/features/settings/components/SourcesList.tsx#endRemoteAccess
  - says: The temperature, feels-like and wind on an activity are the weather intervals.icu holds for it, and its activity streams carry them.
    proof: modules/veloqrs/rust/veloqrs/src/net/intervals/endpoints.rs#DEFAULT_STREAM_TYPES
  - says: intervals.icu sends them with the activity, and the activity list says whether it holds weather for each one.
    proof: modules/veloqrs/rust/veloqrs/src/net/intervals/wire.rs#ACTIVITY_FIELDS
  - says: Veloq asks no weather service and sends no position or time to get any.
    proof: modules/veloqrs/rust/veloqrs/src/net/intervals/mod.rs#BASE_URL
  - says: An activity intervals.icu holds no weather for shows none, and a temperature from the device's sensor names the device.
    proof: src/features/activity/components/stats/useActivityStats.ts#fromWeather
  - says: The Conditions card's context reads Weather from intervals.icu when the temperature is intervals.icu's.
    proof: src/features/activity/components/stats/useActivityStats.ts#conditionParts
  - says: The background jobs page says the sync and the downloads bring the weather intervals.icu holds for each activity.
    proof: src/features/settings/components/BackgroundJobPage.tsx#Source
---

intervals.icu è la fonte con più roba dentro. Veloq non ha un account suo né un server che conserva il tuo allenamento: l'accesso collega la libreria sul tuo telefono al tuo account intervals.icu, e le attività vengono copiate sul telefono.

## Cosa porta

Attività, benessere, fitness e forma, il calendario degli allenamenti, e il tuo profilo e le zone. Il calendario viene letto per intero e tenuto sul telefono. Cosa Veloq può rimandargli, e quando, è su [scambiare i piani](../exchanging-plans/). Fitness, fatica, forma ed eFTP sono cifre che intervals.icu calcola, quindi restano vuote senza. Le nuove attività arrivano quando intervals.icu le invia, e per questo serve l'accesso OAuth.

## Meteo

La temperatura, la temperatura percepita e il vento di un'attività sono il meteo che intervals.icu ha per essa. intervals.icu li invia con l'attività, e Veloq li copia insieme al resto. Veloq non chiede a nessun servizio meteo e non invia posizione né ora per ottenerne. Un'attività per cui intervals.icu non ha meteo non ne mostra.

Su un'attività, la scheda Conditions legge **{{label activity.stats.weatherFromIntervals}}** quando la temperatura è di intervals.icu. Una temperatura segnata come del tuo dispositivo è il sensore della registrazione stessa, e la scheda la nomina così.

La pagina dei lavori in background dà la stessa risposta per la sincronizzazione e i download: **{{label backgroundJobs.page.source.weather}}**. Vedi [lavori in background](../../data/background-jobs/).

## Due modi di accedere

- **OAuth** è il modo abituale. Accedi sulla pagina di intervals.icu stessa, Veloq chiede l'accesso in lettura a attività, benessere, calendario e impostazioni, e chiede l'accesso in scrittura alle attività quando la prima registrazione vuole caricarsi, e l'accesso in scrittura al calendario quando accendi **{{label planExchange.switch}}**. All'accesso chiede solo la lettura. Lo scambio passa da un piccolo relay che custodisce il segreto dell'app e nessuno dei tuoi dati. Permette a intervals.icu di inviare avvisi al telefono.
- **Una chiave API** è una chiave che copi dalle impostazioni di intervals.icu. Veloq la verifica con intervals.icu prima di tenerla. Non può ricevere avvisi push.

Apri la fonte dal tuo elenco **{{label sources.title}}** per passare dall'una all'altra. Quale hai usato è indicato nella pagina della fonte.

{{gallery source-detail intervals}}

## Quando cancelli un'attività lì

Un'attività che cancelli su intervals.icu sparisce dal telefono alla sincronizzazione successiva, a meno che un'altra fonte non la tenga. Veloq ne conserva una voce nella cronologia con nome, sport, inizio, distanza e il motivo per cui è sparita. La voce resta dopo che l'attività se n'è andata.

## Toglierlo

Rimuovere intervals.icu mantiene ogni attività e cifra che ha portato. Un accesso OAuth viene chiuso anche su intervals.icu, e questo disconnette ogni altro telefono che usa lo stesso account. Vedi [rimuovere una fonte](../removing-a-source/).

Per cosa ti dà una fonte che le altre non danno, vedi [cosa funziona senza intervals.icu](../advanced/without-intervals-icu/).
