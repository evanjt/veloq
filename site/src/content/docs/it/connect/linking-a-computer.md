---
title: Collegare un computer
description: Scansiona un codice e un browser può leggere la tua libreria. Cosa toccare su ogni lato, cosa ti viene chiesto e come annullare.
sidebar:
  order: 2
translatedFrom: 295030c1752493f652d1075a93468799bcc89471
claims:
  - says: A removed computer's name and its changes stay for ninety days unless cleared, and its deletes, imports and exports stay for ninety days.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/link/devices.rs#REMOVED_KEEP_DAYS
  - says: Connect is not behind an experimental switch, and Linked devices is always in Settings.
    proof: src/features/settings/screens/SettingsTabScreen.tsx
  - says: A link code lasts two minutes and can be used once.
    proof: modules/veloqrs/rust/veloq-link/src/pairing.rs#PAIRING_TTL_SECS
  - says: A link lapses after thirty days without a connection, and each connection renews it.
    proof: modules/veloqrs/rust/veloq-link/src/pairing.rs#LINK_TTL_SECS
  - says: The phone asks what the browser may do before anything is shared, reading is always given, and deleting starts off.
    proof: src/features/settings/components/PairingAskSheet.tsx
  - says: The page keeps a copy of the library in the browser unless the athlete turns that off, and anyone who can use that browser can read it.
    proof: web/connect/session.ts#KEEP_COPY
  - says: A browser that is unlinked from the page can also be removed from the phone, and the phone can remove it on its own.
    proof: web/connect/shell/AccountMenu.tsx
  - says: The page says to use a current Chrome, Edge or Firefox where it cannot link.
    proof: src/i18n/locales/en-GB.json#unsupported
  - says: A day after a computer is linked, the phone posts one notification that names it and when it was linked, and removing the computer cancels that notification.
    proof: src/features/settings/lib/notifications/notificationService.ts#scheduleLinkNotice
---

Connect porta la tua libreria in un browser su un computer, mentre la libreria resta sul telefono. Il collegamento è l'unico passaggio da fare per primo. Richiede un minuto e non c'è nessun account da creare.

## Sul computer

Apri **veloq.fit/connect** in un Chrome, Edge o Firefox aggiornato. La pagina mostra un codice QR e tre passaggi.

{{walk connect-link}}

## Sul telefono

Apri **{{label settings.groupKeeps}}** nelle Impostazioni, poi **{{label remoteLink.title}}**.

{{walk settings-linked-devices}}

Tocca **{{label remoteLink.link}}**. La fotocamera si apre come **{{label remoteLink.scanTitle}}**. Puntala sul codice del computer. Il telefono accetta un codice per {{fact link.pairingSeconds}} secondi e una volta sola. La pagina ne disegna uno nuovo mentre aspetta, e un codice già usato o scaduto viene rifiutato.

## Cosa ti viene chiesto

Prima di condividere qualsiasi cosa, il telefono chiede cosa può fare il browser. La lettura della tua libreria è sempre concessa. Gli altri sono interruttori, mostrati per i permessi che il browser ha chiesto, e la pagina li chiede tutti. Modifica e importazione partono attive, l'eliminazione parte spenta:

- **{{label remoteLink.allowEdit}}** gli permette di rinominare e cambiare impostazioni e sezioni.
- **{{label remoteLink.allowImport}}** gli permette di portare dentro file di attività.
- **{{label remoteLink.allowDelete}}** gli permette di rimuovere sezioni, allenamenti di forza ed etichette. Nessun permesso elimina un'attività.

Tocca **{{label remoteLink.confirm}}** per collegare, oppure **{{label remoteLink.decline}}** per fermarti. Il browser è indicato con marca e sistema, per esempio Chrome su Windows. Puoi rinominarlo dopo.

Dopo il collegamento il telefono può chiederti se Veloq può inviare notifiche. È così che un browser collegato chiede al telefono cosa è cambiato quando Veloq non è aperta.

Un giorno dopo il collegamento di un computer, il telefono pubblica una notifica che lo nomina e indica il giorno del collegamento. Toccarla apre la pagina di quel computer, dove c'è {{label remoteLink.remove}}. Rimuovere il computer annulla la notifica.

## Cosa può vedere

Un browser collegato può leggere tutto ciò che nella tua libreria i suoi permessi consentono, e il telefono mostra chi sta leggendo mentre accade. Non esiste nessuna copia su un server di Veloq. Per impostazione predefinita la pagina tiene una copia nel browser, così si apre anche quando il telefono è lontano, e il menu dell'account ha un interruttore per non tenerne nessuna. La copia è cifrata con una chiave tenuta nella stessa memoria del browser, quindi è privata quanto l'account e il disco di quel computer: chiunque possa usare quel browser può leggerla. Su un computer condiviso, collega per una sola sessione o spegni la copia. Il dettaglio di cosa attraversa il collegamento è in [cosa invia il collegamento](../advanced/what-the-link-sends/).

## Quanto dura

Un collegamento scade dopo {{fact link.idleDays}} giorni senza connessione, e ogni connessione lo rinnova. Un computer che usi ogni settimana resta collegato. Uno che lasci per una stagione chiede una nuova scansione.

## Togliere un collegamento

Può farlo ciascuno dei due lati.

- Sul computer, apri il menu dell'account e scegli **{{label connectPage.unlink}}**. Se il telefono è connesso, una finestra offre di rimuoverlo anche dal telefono. Altrimenti il telefono lascia cadere il browser alla scadenza del collegamento, oppure lo rimuovi tu da lì. In entrambi i casi la pagina cancella le sue chiavi e la sua copia.
- Sul telefono, apri **{{label remoteLink.title}}**, scegli il dispositivo e **{{label remoteLink.remove}}**. La pagina cancella la sua copia alla prossima volta che raggiunge il telefono, o alla scadenza del collegamento.

Nessuna delle due cose elimina qualcosa dal tuo telefono.

Un computer rimosso passa in **{{label remoteLink.removedTitle}}** in fondo all'elenco, con ciò che ha modificato. Il suo nome resta fino a {{fact link.removedKeepDays}} giorni a meno che tu non tocchi **{{label remoteLink.removedClear}}**. Anche le eliminazioni, le importazioni e le esportazioni che ha fatto restano per {{fact link.removedKeepDays}} giorni.

## Se non si collega

Vedi [quando il collegamento non si forma](../when-the-link-does-not-form/).
