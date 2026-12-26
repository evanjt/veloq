---
title: Garmin
description: Leggere le tue attività e il benessere Garmin con una chiave creata in Garmin Connect, da sola o insieme a intervals.icu.
sidebar:
  order: 3
translatedFrom: b600ade856a10351ab897ad75d8cbe878492e706
claims:
  - says: The Garmin source brings every activity back to your first, and your wellness, and needs a key you make in Garmin Connect.
    proof: src/features/settings/components/AddSourceSheet.tsx#DETAIL_KEY
  - says: The key is kept on the phone and sent only to Garmin, never to Veloq's server.
    proof: src/features/settings/components/GarminConnector.tsx
  - says: A Garmin key needs no intervals.icu account.
    proof: src/shared/app/source/index.ts#SOURCES
  - says: Garmin is checked for new activities when the app opens, and by a pull in the background.
    proof: src/features/settings/components/SourcesList.tsx#UPDATES_KEY
  - says: A Garmin key added beside an intervals.icu sign-in never replaces it.
    proof: src/features/auth/components/GarminSetupHost.tsx
  - says: Activities intervals.icu does not have are kept in the library and shown in the lists, and do not change the fitness figures.
    proof: src/i18n/locales/en-GB.json#feedHintIntervals
  - says: When intervals.icu and Garmin hold activities on the same days but almost none match, the Sources list warns that each activity can show twice.
    proof: src/i18n/locales/en-GB.json#overlapTitle
  - says: Removing Garmin deletes the key from the phone, and the key keeps working at Garmin until you delete it there.
    proof: src/features/settings/lib/sourceRemoval.ts#withRemovalEffects
  - says: An activity deleted on Garmin stays in the library.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/library/sources.rs
---

Alcune attività Garmin non arrivano mai a intervals.icu, e altre arrivano senza i loro dati. Una chiave Garmin permette a Veloq di leggerle direttamente da Garmin. Riporta ogni attività fino alla tua prima, e il tuo benessere.

## Creare la chiave

La chiave la crei in Garmin Connect. Il foglio Garmin di Veloq rimanda alla pagina, prende la chiave che incolli e dice subito se Garmin l'ha accettata, se è stata copiata per intero e se può leggere le tue attività. La chiave resta sul telefono e va solo a Garmin. Usala nel rispetto dei termini di Garmin.

## Da sola, o insieme a intervals.icu

Non serve nessun account intervals.icu. Se accedi anche con intervals.icu, la chiave viene aggiunta accanto e non lo sostituisce mai, quindi gli avvisi e il calendario di intervals.icu restano attivi. Le attività che intervals.icu non ha restano nella tua libreria e compaiono nelle tue liste, ma non cambiano i valori di condizione fisica. Se entrambi hanno attività negli stessi giorni ma quasi nessuna combacia, l'elenco Sources avverte che ogni attività può comparire due volte.

## Quando si aggiorna

Garmin non invia notifiche push. Veloq scarica quando l'app si apre e all'aggiornamento, e in background, quindi un'attività di stamattina c'è quando apri l'app, non nel secondo in cui finisce. Il primo scaricamento torna indietro un mese alla volta e può richiedere un po'. Puoi metterlo in pausa dalla sua pagina in Background jobs, e Resume riprende dal mese raggiunto. Una pausa dura finché non la togli, e l'aggiornamento non la toglie. Cancel run termina il passaggio in corso senza una pausa. Se Garmin rifiuta la chiave, la pagina offre Open the Garmin page, dove la sostituisci. Il dettaglio è in [come funziona la sincronizzazione](../advanced/how-sync-works/).

## Toglierla

Rimuovere Garmin cancella la chiave dal telefono e tiene ogni attività che ha portato. Ti servirà una nuova chiave per collegarti di nuovo, e la vecchia continua a funzionare presso Garmin finché non la elimini lì. Un'attività che elimini su Garmin non viene rimossa da Veloq. Vedi [rimuovere una fonte](../removing-a-source/).
