---
title: Eliminare i tuoi dati
description: Uscire dall'account, eliminare la libreria su questo telefono e cosa conserva ciascuna azione.
sidebar:
  order: 7
translatedFrom: 931148c869378258849ffba3edf4ef9d771136ad
claims:
  - says: Remove this source takes one source off the library and keeps every activity and figure it brought.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/library/sources.rs#remove_source
  - says: With no other source connected, Sign out keeps the library on the phone and removes the credentials of the source it signed in through.
    proof: src/shared/app/AuthStore.ts#signOut
  - says: With another source connected, Sign out removes the source it signed in through and the library stays open on the others.
    proof: src/shared/app/AuthStore.ts#signOut
  - says: Removing intervals.icu can also end Veloq's access at intervals.icu, and the confirm says so.
    proof: src/shared/app/AuthStore.ts#removeSource
  - says: The confirm for Sign out names the source it removes and the sources that stay.
    proof: src/features/settings/components/LibraryActionsSection.tsx#LibraryActionsSection
  - says: Delete library signs out and deletes the library on the phone, and the confirm lists what comes back, what is deleted and what is kept.
    proof: src/shared/storage/wipeInventory.ts#WIPE_INVENTORY
  - says: Recordings made on the phone are kept by a wipe.
    proof: src/shared/storage/wipeInventory.ts#WIPE_INVENTORY
  - says: The confirm names the backups already saved to a folder, a server, Google Drive or iCloud Drive, which the wipe leaves where they are.
    proof: src/shared/storage/wipeInventory.ts#savedElsewhereText
  - says: Delete library offers to back up first.
    proof: src/features/settings/components/LibraryActionsSection.tsx#backUpFirst
---

Le azioni sono tre e solo l'ultima elimina la tua libreria.

{{gallery library-actions signed-in}}

## {{label sources.remove}}

Toglie una fonte dalla libreria: intervals.icu, una chiave Garmin, file importati o l'archivio salute del telefono. Ogni attività e ogni cifra che ha portato resta nella libreria e conta ancora nelle tue sezioni, nei record e nella heatmap. La conferma indica cosa si ferma, come gli allenamenti pianificati, i caricamenti e gli avvisi mentre Veloq è chiuso. Rimuovere intervals.icu può anche chiudere l'accesso di Veloq a intervals.icu, e la conferma lo dice.

## {{label settings.signOut}}

Ti fa uscire dalla fonte con cui hai effettuato l'accesso. Se non è collegata nessun'altra fonte, attività, sezioni e impostazioni restano sul telefono, quindi rientrare nello stesso account è rapido e funziona senza rete.

Se è collegata un'altra fonte, l'uscita rimuove la fonte con cui hai effettuato l'accesso, come fa {{label sources.remove}}. La libreria resta aperta sulle altre e la conferma le nomina.

## {{label settings.deleteLibrary}}

Ti fa uscire ed elimina la libreria su questo telefono. Non si può annullare. Prima di fare qualsiasi cosa mostra un elenco in quattro parti:

- cosa torna quando accedi di nuovo, come le attività da intervals.icu e le sezioni trovate al loro interno.
- cosa viene eliminato per sempre, come le tue modifiche alle attività, le etichette, le soglie e le zone, i nomi e le modifiche delle sezioni, la configurazione del back-up, la chiave di recupero dei back-up, i sensori abbinati, le sessioni di forza e i browser collegati.
- cosa resta sul telefono, cioè le attività che hai registrato con lui.
- i back-up già salvati in una cartella, su un server, su Google Drive o su iCloud Drive, che la cancellazione lascia dove sono. L'elenco li nomina solo quando un back-up si trova in uno di questi posti.

Leggi la parte centrale. È quella che conta. Se vuoi una copia prima, la conferma offre un back-up prima di procedere e poi te lo chiede di nuovo. Se un back-up si trova già in una cartella, su un server, su Google Drive o su iCloud Drive e non hai riscritto la tua chiave di recupero per verificarla, la conferma offre prima **{{label alerts.disconnectAndClearShowKey}}**. Salva la chiave prima di eliminare, perché il telefono la dimentica e un back-up conservato altrove si apre solo con una copia che hai salvato. Per vedere cosa contiene un back-up e dove va, guarda **{{label backup.title}}**.

{{walk settings-backup}}

## Cosa non viene toccato

Un back-up che hai già messo in una cartella, su un server, su Google Drive o su iCloud Drive resta dove l'hai messo. Uscire da Google Drive lascia lì i back-up, e Veloq resta elencato tra le connessioni del tuo account Google finché non lo rimuovi da lì. Sono la rimozione, o l'eliminazione dei dati nascosti dell'app nelle impostazioni di Drive, a cancellare i back-up. Eliminali dove si trovano.

I dati che conserviamo noi sono pochi: il proxy di accesso e il token push del tuo dispositivo. [Elimina i tuoi dati Veloq](/delete-data/) spiega come chiedere di cancellarli.
