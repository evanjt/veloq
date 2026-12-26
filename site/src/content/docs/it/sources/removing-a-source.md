---
title: Rimuovere una fonte
description: Cosa smette di fare la rimozione di una fonte, cosa tiene e l'unica cosa che elimina.
sidebar:
  order: 6
translatedFrom: a22c3b9e0613afdae6a3437cc92ecb9dcf9d83c3
claims:
  - says: Removing a source disables its row and stamps it rather than deleting it, so adding it back is the same row, and it touches no row of any other table.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/library/sources.rs
  - says: The removal asks once, says every activity and figure it brought stays and still counts in sections, records and the heatmap, and then lists what stops, what is hidden, what is refused and how its activities are held.
    proof: src/features/settings/lib/sourceRemoval.ts#removalLines
  - says: The things that can stop are planned workouts, search, uploads, alerts, how you felt, and weather and other activity figures.
    proof: src/features/settings/lib/sourceRemoval.ts#stoppedWords
  - says: Recordings waiting to upload are refused when intervals.icu is removed.
    proof: src/features/settings/lib/sourceRemoval.ts
  - says: Removing the Garmin source deletes the Garmin key from the phone, and removing the intervals.icu OAuth source also ends Veloq's access at intervals.icu.
    proof: src/features/settings/lib/sourceRemoval.ts#withRemovalEffects
  - says: A removed source stays in the list with its activities kept, and adding it back goes through the add sheet.
    proof: src/i18n/locales/en-GB.json#removedKeeps
---

Puoi togliere una fonte in qualsiasi momento, una alla volta. La libreria sta sul tuo telefono, quindi la rimozione cambia ciò che la libreria continua a ricevere, non ciò che contiene già.

## Cosa resta

Ogni attività e ogni dato portato dalla fonte resta e conta ancora nelle tue sezioni, nei record e nella heatmap. Rimuovere intervals.icu non toglie le tue attività dal telefono, e rimuovere Garmin non toglie le tue attività Garmin.

## Cosa ti dice la conferma

{{gallery source-detail intervals}}

La pagina della fonte ha una riga, **{{label sources.remove}}**, che la rimuove. Chiede una volta sola ed elenca, per quella fonte:

- cosa si ferma: allenamenti pianificati, ricerca, caricamenti, avvisi, come ti sei sentito, e meteo e altri dati delle attività, quando arrivano solo da quella fonte
- gli allenamenti pianificati da oggi in poi, che restano nascosti finché non aggiungi di nuovo intervals.icu. I giorni già passati tengono ciò che era pianificato per loro
- le registrazioni in attesa di caricamento, che vengono rifiutate
- quante attività sono presenti anche in un'altra fonte, e quante non sono in nessun'altra e restano sul telefono
- i dettagli del profilo e le soglie che ha fornito, le uniche cose eliminate

Rimuovere Garmin elimina anche la chiave dal telefono. La chiave continua a funzionare presso Garmin finché non la elimini lì. Rimuovere un accesso intervals.icu con OAuth termina anche l'accesso di Veloq a intervals.icu, il che disconnette gli altri telefoni che usano l'account. Se intervals.icu non è raggiungibile per terminarlo, Veloq lo dice e puoi rimuovere l'accesso nelle impostazioni di intervals.icu.

## Aggiungerla di nuovo

Una fonte rimossa resta nell'elenco segnata come rimossa, con le sue attività conservate. Sceglierla apre il foglio di aggiunta, e aggiungerla di nuovo riusa la stessa riga. Garmin richiede una nuova chiave.

## Archivi salute

Rimuovere Health Connect o Apple Health conserva i suoi allenamenti. Eliminare un allenamento nell'app salute, invece, lo rimuove da Veloq a meno che tu non gli abbia aggiunto qualcosa.

Un orologio con il cavo non è una fonte che si aggiunge o si rimuove. Spegni **{{label experimental.usbWatch.title}}** nella pagina delle funzioni sperimentali per fermarlo, e ciò che ha portato resta, come con qualsiasi file. Vedi [Un orologio Garmin con il cavo](../garmin-watch-cable/).

Per cosa ti dà ogni fonte, vedi [intervals.icu](../intervals-icu/), [Garmin](../garmin/), [file](../files-and-whole-exports/), [Apple Health](../apple-health/) e [Health Connect](../health-connect/).
