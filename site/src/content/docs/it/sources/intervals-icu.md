---
title: intervals.icu
description: Cosa porta l'accesso con intervals.icu, come resta aggiornato e OAuth contro una chiave API.
sidebar:
  order: 2
translatedFrom: 1b15a343fe66e6317625e76a25c6151508f42bdf
claims:
  - says: The intervals.icu source brings activities, wellness, fitness and form, the training calendar, and profile and zones.
    proof: src/features/settings/components/SourcesList.tsx#BRINGS_NOUNS
  - says: Signing in with intervals.icu asks for read access to activities, wellness, the calendar and settings, and asks for write access to activities when the first recording wants to upload.
    proof: src/features/auth/constants.ts
  - says: An API key is checked with intervals.icu before it is kept.
    proof: src/features/auth/hooks/useApiKeyLogin.ts
  - says: Push notifications are available with an OAuth sign-in and not with an API key.
    proof: src/shared/app/source/index.ts#remotePush
  - says: A signed-in intervals.icu source shows a button to use an API key instead, or OAuth instead, from its own page.
    proof: src/features/settings/components/SourcesList.tsx#useIntervalsKeySwitch
  - says: Fitness, fatigue, form and eFTP come from intervals.icu alone and stay blank without it.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/wellness_resolve.rs#PRECEDENCE
  - says: Removing an OAuth intervals.icu source also ends Veloq's access at intervals.icu, for every phone using the account.
    proof: src/features/settings/components/SourcesList.tsx#endRemoteAccess
---

intervals.icu è la fonte con più roba dentro. Veloq non ha un account suo né un server che conserva il tuo allenamento: l'accesso collega la libreria sul tuo telefono al tuo account intervals.icu, e le attività vengono copiate sul telefono.

## Cosa porta

Attività, benessere, fitness e forma, il calendario degli allenamenti, e il tuo profilo e le zone. Fitness, fatica, forma ed eFTP sono cifre che intervals.icu calcola, quindi restano vuote senza. Le nuove attività arrivano quando intervals.icu le invia, e per questo serve l'accesso OAuth.

## Due modi di accedere

- **OAuth** è il modo abituale. Accedi sulla pagina di intervals.icu stessa, Veloq chiede l'accesso in lettura a attività, benessere, calendario e impostazioni, e chiede l'accesso in scrittura solo quando la prima registrazione vuole caricarsi. Lo scambio passa da un piccolo relay che custodisce il segreto dell'app e nessuno dei tuoi dati. Permette a intervals.icu di inviare avvisi al telefono.
- **Una chiave API** è una chiave che copi dalle impostazioni di intervals.icu. Veloq la verifica con intervals.icu prima di tenerla. Non può ricevere avvisi push.

Apri la fonte dal tuo elenco **{{label sources.title}}** per passare dall'una all'altra. Quale hai usato è indicato nella pagina della fonte.

{{gallery source-detail intervals}}

## Quando cancelli un'attività lì

Un'attività che cancelli su intervals.icu sparisce dal telefono alla sincronizzazione successiva, a meno che un'altra fonte non la tenga. Veloq ne conserva una voce nella cronologia con nome, sport, inizio, distanza e il motivo per cui è sparita. La voce resta dopo che l'attività se n'è andata.

## Toglierlo

Rimuovere intervals.icu mantiene ogni attività e cifra che ha portato. Un accesso OAuth viene chiuso anche su intervals.icu, e questo disconnette ogni altro telefono che usa lo stesso account. Vedi [rimuovere una fonte](../removing-a-source/).

Per cosa ti dà una fonte che le altre non danno, vedi [cosa funziona senza intervals.icu](../advanced/without-intervals-icu/).
