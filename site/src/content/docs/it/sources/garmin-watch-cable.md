---
title: Un orologio Garmin con il cavo
description: Leggere le attività direttamente da un orologio Garmin collegato a un telefono Android, cosa significa ogni messaggio e cosa non può fare.
sidebar:
  order: 4
translatedFrom: fb3b09860c309c4b0d2b4db0814d61ab3181f45d
claims:
  - says: Watch import is an experimental feature, off until turned on, and Android only.
    proof: src/features/settings/lib/experimentalFeatures.ts#EXPERIMENTAL_FEATURES
  - says: Veloq reads the watch and never writes to it.
    proof: src/features/settings/components/WatchImportPage.tsx
  - says: The watch screen says one line for each state of the watch, and offers the action that state allows.
    proof: src/features/settings/lib/watchImportLines.ts#watchImportAction
  - says: A watch that stays getting ready past the limit gets a line that says how to reseat it.
    proof: src/features/settings/lib/watchImportLines.ts#PREPARING_SLOW_MS
  - says: A read keeps going with Veloq closed or the screen left, and Cancel stops it after the file in hand.
    proof: modules/veloq-usb-watch/android/src/main/java/com/veloq/usbwatch/WatchReadService.kt
  - says: With the feature off, a listed watch posts one offer in the notification panel, and the phone's device list is the only thing read.
    proof: src/features/settings/lib/notifications/watchCableNotice.ts
  - says: The watch mark in the title bar shows while the feature is on, outside demo, on Android, with a watch on the cable.
    proof: src/shared/ui/WatchCableHeaderItem.tsx
  - says: The watch screen lists the files the library lacks, and counts those it probably holds already.
    proof: src/features/settings/lib/watchImport.ts#splitWatchAnswers
---

Un orologio Garmin può passare al telefono i suoi file di attività attraverso il cavo di ricarica. Veloq li legge, tiene quelli che mancano alla tua libreria e lo fa senza che l'orologio sincronizzi prima con nulla. Torna utile per l'uscita che non è mai arrivata a Garmin Connect e per un viaggio senza segnale.

## Cosa ti serve

- un telefono Android e il cavo fornito con l'orologio, con un adattatore se il telefono ha una porta diversa
- un orologio Garmin impostato sulla modalità USB **telefono** o **MTP**, non archiviazione di massa
- la funzione attiva: apri **{{label experimental.title}}** nel gruppo **{{label about.developer}}** delle Settings e accendi **{{label experimental.usbWatch.title}}**

Senza alcun account, la prima schermata ha una riga, **{{label login.startWatch}}**, che porta le attività dell'orologio via cavo. {{label login.watchBrings}}

È un'anteprima, quindi resta spenta finché non la accendi. Da spenta, con un orologio Garmin collegato, il pannello delle notifiche la propone una volta, e un tocco la accende e apre la schermata dell'orologio. Quella proposta legge solo l'elenco dei dispositivi collegati del telefono e nient'altro.

## Leggere l'orologio

Collega l'orologio. Un simbolo dell'orologio compare nella barra del titolo finché è sul cavo, e apre la schermata dell'orologio, intitolata **{{label watchImport.title}}**.

{{walk watch-import}}

La prima volta, salva l'attività sull'orologio e lascialo sincronizzare prima, poi tocca **{{label watchImport.action.connect}}**. Android chiede di lasciare usare il dispositivo a Veloq. Veloq legge poi l'elenco dei file dell'orologio, mette da parte quelli che la libreria ha già e mostra il resto sotto **{{label watchImport.listTitle}}**. Scegline alcuni o prendili tutti, e Veloq li copia e li importa come qualsiasi altro file.

Un orologio può impiegare fino a {{fact watch.gettingReadySeconds}} secondi per essere pronto, quindi dagli un minuto prima di metterti a smanettare.

Una lettura va avanti se lasci la schermata o chiudi Veloq. I file già copiati restano, quindi un cavo staccato a metà ti costa il file in corso e nient'altro. **{{label watchImport.action.cancel}}** si ferma dopo il file in corso.

## Cosa significa ogni messaggio

| La schermata dice | Cosa significa | Cosa fare |
|---|---|---|
| {{label watchImport.line.absent}} | Niente sul cavo che il telefono riconosca. | Controlla che il cavo porti dati, non solo carica. |
| {{label watchImport.line.preparing}} | L'orologio si sta aprendo al telefono. | Aspetta. |
| {{label watchImport.line.preparingSlow}} | Non ha risposto in tempo. | Fai come dice: ricollega il cavo e controlla la modalità USB dell'orologio. |
| {{label watchImport.line.needsTap}} | Android non ha ancora fatto entrare Veloq. | Tocca {{label watchImport.action.connect}} e accetta. |
| {{label watchImport.line.busy}} | L'orologio sta usando la propria memoria, per esempio per salvare un'attività. | Aspetta, poi riprova. |
| {{label watchImport.line.ready}} | Tutto è a posto. | Tocca {{label watchImport.action.read}}. |
| {{label watchImport.line.finished}} | I file richiesti sono stati copiati. | Scollega, oppure leggi di nuovo. |
| {{label watchImport.line.stalled}} | L'orologio ha smesso di rispondere a metà lettura. | Ricollega il cavo e riprova una volta. |
| {{label watchImport.line.unsupported}} | Veloq non è riuscito a parlare con questo orologio. | Imposta la sua modalità USB su telefono o MTP. |
| {{label watchImport.line.off}} | Due errori di fila, quindi la funzione si è spenta da sola. | Tocca {{label watchImport.action.turnOn}} quando vuoi riprovare. |

## Sicurezza

Veloq legge soltanto dal tuo orologio. Non vi scrive nulla e non vi cancella nulla.

Qualsiasi connessione USB a un orologio può comunque riavviarlo o interrompere una registrazione in corso, qualunque cosa ci sia dall'altra parte. Salva l'attività e sincronizza l'orologio prima di collegarlo.

## Cosa non può fare

- Non funziona su iPhone.
- Non raggiunge un orologio che il telefono vede come un'unità. Imposta invece l'orologio sulla modalità telefono o MTP.
- Legge le attività. Sonno e variabilità della frequenza cardiaca possono aver già lasciato l'orologio, quindi arrivano dalla tua chiave Garmin o da un'altra fonte, non dal cavo.

Un'attività che l'orologio conserva compare nel suo elenco **{{label activity.places.title}}** come **{{label activity.places.watch.name}}**, in [dentro un'attività](../../activities-and-the-map/inside-an-activity/). Le altre vie Garmin sono in [Garmin](../garmin/).
