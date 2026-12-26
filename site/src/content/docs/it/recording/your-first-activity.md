---
title: La tua prima attività
description: Avviare una registrazione dal feed, cosa mostra la schermata mentre ti muovi e cosa succede quando ti fermi.
sidebar:
  order: 2
translatedFrom: db2aa52b9a44cf4f142a78c7a21fb8b399514271
claims:
  - says: The record button is on the feed and is not shown while a recording is under way.
    proof: src/features/recording/components/RecordFAB.tsx#RecordFAB
  - says: Sports are offered in three modes, with GPS, indoors with no GPS, and logged by hand.
    proof: src/features/recording/lib/recordingModes.ts
  - says: A library signed in to intervals.icu, with a Garmin connection, with files only or in the demo can record, and only an intervals.icu library with write access uploads.
    proof: src/features/recording/hooks/useCanRecord.ts#useCanRecord
  - says: The review fills in a name from the time of day and the sport, and asks for a type and notes.
    proof: src/features/recording/hooks/useActivityNameGeneration.ts
  - says: The first save that could upload asks whether to upload recordings to intervals.icu, and the answer sets Auto-upload.
    proof: src/features/recording/lib/saveReviewedRecording.ts
  - says: A recording is saved on the phone first and uploaded after, and intervals.icu is the only place it is uploaded to.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/recording_destination.rs
  - says: The phone's copy of an uploaded recording is removed once the upload is confirmed, and the activity stays in the library as the synced one.
    proof: modules/veloqrs/rust/veloqrs/src/net/upload_recording/owed.rs
  - says: A recording is backed up on the phone while it runs, and an interrupted one is offered back on the record screen.
    proof: src/features/recording/lib/interruptedRecording.ts
---

Per registrare non ti serve un orologio né un sensore. Il GPS del telefono basta per una camminata, una corsa o un giro in bici, e la stessa schermata registra una sessione al chiuso o una partita a tennis.

## Partire

Tocca il pulsante rotondo nella scheda **{{label navigation.feed}}**. Apre **{{label recording.startActivity}}**.

{{walk feed-record}}

Scegli uno sport dai chip. Gli ultimi che hai usato vengono per primi, e **{{label recording.moreSports}}** mostra l'elenco completo. Uno sport appartiene a una di tre modalità:

- **Con GPS** (distanza, velocità e una mappa).
- **Al chiuso** (un rullo, un tapis roulant, una piscina): il GPS non serve, e le cifre arrivano dai sensori se ne hai.
- **Registrata a mano**: il pulsante di avvio apre un modulo invece di un cronometro. La durata che scrivi finisce nel momento in cui tocchi **{{label recording.continue}}**, quindi l'attività comincia tutto quel tempo prima.

Poi tocca il pulsante di avvio, che porta il nome dello sport che fa partire.

Se non hai fatto l'accesso da nessuna parte, la schermata di registrazione ti chiede prima di accedere. Possono registrare anche una libreria con un accesso Garmin, solo file, o la demo. In questi casi l'attività resta sul telefono, perché Veloq non ha un posto dove inviarla.

## Mentre ti muovi

La schermata mostra il cronometro e le cifre dello sport, e una mappa per un'attività con GPS. Finché non scegli diversamente, le cifre sono quelle che i sensori abbinati e la registrazione stessa possono riempire: velocità o passo, distanza, tempo in movimento e dislivello, con frequenza cardiaca, potenza e cadenza in più quando le fornisce un sensore. Tieni premuta una cifra per cambiare quali mostrare. Una modifica fatta in un'attività di ciclismo resta al ciclismo, e le corse tengono le loro. Pausa, lap e fine sono nella stessa schermata, e un blocco evita che una tasca ponga fine alla sessione. Blocca il telefono o passa a un'altra app e la registrazione continua. Tocca **{{label recording.returnToRecording}}** in qualsiasi schermata per tornarci.

[GPS e pausa automatica](../advanced/gps-and-auto-pause/) spiega come si filtra la posizione e quando una sosta diventa una pausa.

## Quando ti fermi

**{{label recording.reviewActivity}}** compila un nome in base all'ora del giorno e allo sport. Dagli un tipo e delle note. Se ti sei fermato tardi su una traccia GPS, tocca **{{label recording.trim}}** sulla mappa per tagliare le estremità. Poi salva, riprendi o scarta.

Veloq salva prima sul telefono. La prima volta che un salvataggio potrebbe essere caricato, chiede **{{label recording.autoUploadQuestionTitle}}**. **{{label recording.autoUploadQuestionUpload}}** attiva il caricamento automatico, e **{{label recording.autoUploadQuestionKeep}}** lascia le tue registrazioni sul telefono finché non ne invii una tu.

Quando intervals.icu conferma un caricamento, Veloq rilegge l'attività e rimuove la propria registrazione. Quello che resta è l'attività sincronizzata nella tua libreria, non una seconda copia.

## Se viene interrotta

Una registrazione ha un back-up mentre gira. Se il telefono si riavvia o il sistema chiude Veloq, apri la schermata di registrazione e ti offre di riprendere. Vedi [riprendere una registrazione](../advanced/resuming-a-recording/).
