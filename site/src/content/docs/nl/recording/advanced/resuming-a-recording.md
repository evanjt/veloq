---
title: Een opname hervatten
description: Hoe vaak een lopende opname wordt bewaard, wat er gebeurt als de telefoon Veloq midden in een rit sluit en hoe de activiteit terugkomt.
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

Een telefoon kan een app op elk moment sluiten: de batterijbesparing, een telefoontje, geheugendruk. Veloq schrijft een opname onderweg op, zodat een activiteit niet verloren gaat als dat gebeurt.

## Wat er wordt geschreven, en wanneer

Terwijl je opneemt, bewaart Veloq de activiteit op de telefoon:

- elke {{fact recording.backupSeconds}} s,
- bij elke wijziging van toestand, dus een pauze, een hervatting of een stop,
- bij elke ronde,
- en als de app van het scherm verdwijnt.

De timer stopt als het scherm stopt. Buiten de voorgrond schrijft elk pakket posities van de locatiedienst de back-up, en binnen doet elke sensormeting dat. Een kill verliest dus hooguit één interval van de activiteit, mits de schrijfacties slagen. Mislukt er een, dan zegt het opnamescherm dat, want vanaf dan zou een kill alles verliezen sinds de laatste schrijfactie die wel slaagde.

Het interval is {{fact recording.backupSeconds}} s omdat iOS een app na het verdwijnen van het scherm even de tijd geeft om zijn werk af te maken.

{{diagram interrupted-ride-returns}}

## Hoe de activiteit wordt teruggeboden

De volgende keer dat je het **opnamescherm** opent, en alleen daar, vraagt een kaart boven de kaartweergave **{{label recording.resumePrevious}}** en zegt wanneer de activiteit begon en hoeveel bewegingstijd ze had. Het is een kaart en geen pop-up, dus het scherm blijft bruikbaar terwijl je beslist. Je krijgt:

- **{{label recording.controls.resume}}**, dat de activiteit opent.
- **{{label recording.resumeLater}}**, dat de vraag sluit en de activiteit bewaart. Bij de volgende start wordt opnieuw gevraagd.
- **{{label recording.discard}}**, dat de back-up verwijdert.

Veloq vraagt alleen als je bent ingelogd en er geen andere opname bezig is. Een back-up van een activiteit die de bibliotheek al heeft, wat betekent dat de activiteit wel was bewaard voordat de app sloot, wordt verwijderd in plaats van aangeboden.

## In welke toestand ze terugkomt

Een activiteit komt terug **gepauzeerd**, en de tijd sinds de laatste bewaring telt als gepauzeerde tijd, zodat het gat niet bij je bewegingstijd komt. Twee gevallen verschillen:

- Een activiteit die **auto-pauze** had gepauzeerd blijft auto-gepauzeerd en hervat als je wegrijdt, precies zoals ze zou hebben gedaan.
- Als Android Veloq alleen opnieuw start om een pakket posities af te leveren, blijft een activiteit die opnam gewoon opnemen. Je was in beweging, en de posities dragen hun eigen tijden.

Op Hervat drukken zet dezelfde activiteit voort, met dezelfde rondes, dezelfde gegevensvelden en de route die je volgde.

## Je erover vertellen buiten de app

- **Android.** Als het systeem het proces doodde, zegt een melding op het kanaal **{{label recording.interruptedNotice.channel}}** **{{label recording.interruptedNotice.title}}**, en met een tik erop hervat je.
- **iPhone.** De Live Activity wordt elke {{fact recording.liveActivityRefreshSeconds}} s ververst zolang Veloq leeft. Gaat er {{fact recording.liveActivityStaleSeconds}} s voorbij zonder verversing, dan stopt de kaart zijn klok. Bij een GPS-activiteit, waarvan de locatie-updates Veloq wakker houden, staat er **{{label recording.interruptedNotice.card}}**. Bij een indooractiviteit kan Veloq op een vergrendelde telefoon worden opgeschort terwijl het opneemt, dus de kaart toont **{{label recording.interruptedNotice.cardPaused}}** en zegt alleen dat zijn updates pauzeerden. Een kaart voor een krachttraining zegt nooit dat de opname stopte, omdat de engine de training vasthoudt: ze bewaart de oefening en de volgende set en laat alleen het rustaftellen vallen. Een kaart die niets zei zou je naar een app sturen die al die tijd gewoon opnam, dus de marge is ruim.
- Nadat je een activiteit op een iPhone stopt, houdt de kaart zijn eindcijfers tot {{fact recording.liveActivityEndedMinutes}} minuten op het vergrendelscherm, met de tekst **{{label recording.endedCard}}**.

## Uitloggen midden in een rit

Een activiteit hoort bij de atleet die haar begon. Log je tijdens een activiteit uit, dan stopt Veloq haar en houdt haar vast voor die atleet. Ze wordt pas weer aangeboden nadat die atleet inlogt, nooit aan een ander account.
