---
title: Riprendere una registrazione
description: Ogni quanto si salva una registrazione in corso, cosa succede quando il telefono chiude Veloq a metà uscita e come torna l'attività.
sidebar:
  order: 2
translatedFrom: 64fa1774c2f0085fe630be4ef1b66cce237b231b
claims:
  - says: A recording in progress is written to the phone on a timer, on each status change and each lap, and when the app leaves the screen.
    proof: src/features/recording/lib/recordingSession.ts#armBackups
  - says: Where a timer cannot run in the background, each location batch, or indoors each sensor notification, writes the backup instead.
    proof: src/features/recording/lib/backgroundLocation.ts
  - says: The interval between backups is a constant.
    proof: src/features/recording/lib/constants.ts#BACKUP_INTERVAL_MS
  - says: The offer to resume is a card on the record screen, made only there, and only to a signed-in athlete.
    proof: src/features/recording/lib/interruptedRecording.ts#promptInterruptedRecording
  - says: A backup of an activity the library already holds is deleted instead of offered.
    proof: src/features/recording/lib/interruptedRecording.ts#promptInterruptedRecording
  - says: Later leaves the backup and its notice in place, so the next visit offers the activity again.
    proof: src/features/recording/lib/interruptedRecording.ts#promptInterruptedRecording
  - says: A restored activity comes back paused, with the time since the last save credited as paused time.
    proof: src/features/recording/lib/restoreRecordingBackup.ts#restoreRecordingBackup
  - says: An activity that auto-pause paused stays auto-paused, and resumes when the rider sets off.
    proof: src/features/recording/lib/restoreRecordingBackup.ts#restoreRecordingBackup
  - says: A headless location batch keeps a recording activity recording.
    proof: src/features/recording/lib/restoreRecordingBackup.ts#restoreRecordingBackup
  - says: Android shows a notification on the Interrupted recordings channel, and the iPhone card says recording stopped once it goes stale.
    proof: src/features/recording/lib/recordingNotification.ts
  - says: The iPhone card goes stale after a fixed time without a refresh.
    proof: src/features/recording/lib/constants.ts#LIVE_ACTIVITY_STALE_MS
  - says: After a stop the iPhone card stays on the lock screen for a fixed time with the final figures.
    proof: src/features/recording/lib/constants.ts#LIVE_ACTIVITY_ENDED_DISMISS_MS
  - says: Signing out stops an activity and holds it for the athlete who recorded it, and it reopens only for that athlete.
    proof: src/features/recording/lib/holdRecordingOnSignOut.ts#holdRecordingOnSignOut
---

Un telefono può chiudere un'app in qualsiasi momento: il risparmio energetico, una chiamata, la memoria che scarseggia. Veloq scrive la registrazione mentre procede, così un'attività non va persa quando succede.

## Cosa viene scritto, e quando

Mentre registri, Veloq salva l'attività sul telefono:

- ogni {{fact recording.backupSeconds}} s,
- a ogni cambio di stato, cioè una pausa, una ripresa o uno stop,
- a ogni giro,
- e quando l'app lascia lo schermo.

Il timer si ferma quando si ferma lo schermo. Fuori dal primo piano, ogni gruppo di posizioni del servizio di localizzazione scrive il back-up, e al chiuso lo fa ogni lettura dei sensori. Una chiusura forzata perde quindi al massimo un intervallo di attività, purché le scritture arrivino a destinazione. Se una fallisce, la schermata di registrazione lo dice, perché da lì in poi una chiusura forzata farebbe perdere tutto dall'ultima scrittura andata a buon fine.

L'intervallo è di {{fact recording.backupSeconds}} s perché iOS concede a un'app poco tempo per finire il lavoro dopo che lascia lo schermo.

{{diagram interrupted-ride-returns}}

## Come ti viene riproposta l'attività

La prossima volta che apri la **schermata di registrazione**, e solo lì, una scheda sopra la mappa chiede **{{label recording.resumePrevious}}** e dice quando era iniziata l'attività e quanto tempo in movimento aveva. È una scheda e non un pop-up, quindi la schermata resta utilizzabile mentre decidi. Ti vengono offerte tre scelte:

- **{{label recording.controls.resume}}**, che apre l'attività.
- **{{label recording.resumeLater}}**, che chiude la domanda e conserva l'attività. Al prossimo avvio la chiede di nuovo.
- **{{label recording.discard}}**, che elimina il back-up.

Veloq chiede solo se hai effettuato l'accesso e non c'è un'altra registrazione in corso. Un back-up di un'attività che la libreria ha già, cioè che si era salvata prima della chiusura dell'app, viene eliminato invece di essere proposto.

## In che stato torna

Un'attività torna **in pausa**, e il tempo dall'ultimo salvataggio conta come tempo di pausa, così il buco non si somma al tuo tempo in movimento. Due casi sono diversi:

- Un'attività che la **pausa automatica** aveva messo in pausa resta in pausa automatica e riparte quando ti muovi, proprio come avrebbe fatto.
- Quando Android riavvia Veloq solo per consegnare un gruppo di posizioni, un'attività che stava registrando continua a registrare. Ti stavi muovendo, e le posizioni portano i loro orari.

Premendo Resume continui la stessa attività, con gli stessi giri, gli stessi campi dati e il percorso che stavi seguendo.

## Avvisarti fuori dall'app

- **Android.** Se il sistema ha chiuso il processo, una notifica sul canale **{{label recording.interruptedNotice.channel}}** dice **{{label recording.interruptedNotice.title}}**, e toccandola riprendi.
- **iPhone.** La Live Activity viene aggiornata ogni {{fact recording.liveActivityRefreshSeconds}} s finché Veloq è vivo. Se passano {{fact recording.liveActivityStaleSeconds}} s senza un aggiornamento, la scheda ferma il suo cronometro. In un'attività GPS, i cui aggiornamenti di posizione tengono sveglio Veloq, legge **{{label recording.interruptedNotice.card}}**. In un'attività indoor Veloq può essere sospeso su un telefono bloccato mentre registra, quindi la scheda legge **{{label recording.interruptedNotice.cardPaused}}** e dice solo che i suoi aggiornamenti si sono fermati. La scheda di un allenamento di forza non dice mai che la registrazione si è fermata, perché l'allenamento lo tiene il motore: conserva l'esercizio e la serie successiva e perde solo il conto alla rovescia del recupero. Una scheda muta ti manderebbe in un'app che aveva registrato per tutto il tempo, perciò il margine è ampio.
- Dopo che fermi un'attività su iPhone, la scheda tiene le cifre finali nella schermata di blocco per un massimo di {{fact recording.liveActivityEndedMinutes}} minuti, con scritto **{{label recording.endedCard}}**.

## Uscire dall'account durante l'attività

Un'attività appartiene all'atleta che l'ha iniziata. Se esci dall'account durante una, Veloq la ferma e la tiene per quell'atleta. Viene riproposta solo dopo che quell'atleta ha rieffettuato l'accesso, mai a un altro account.
