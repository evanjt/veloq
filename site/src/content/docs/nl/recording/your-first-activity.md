---
title: Je eerste activiteit
description: Een opname starten vanuit de feed, wat het scherm toont terwijl je beweegt en wat ermee gebeurt als je stopt.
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

Je hebt geen horloge of sensor nodig om op te nemen. De gps van de telefoon is genoeg voor een wandeling, een rondje hardlopen of een fietsrit, en hetzelfde scherm logt een indoorsessie of een potje tennis.

## Starten

Tik op de ronde knop op de tab **{{label navigation.feed}}**. Hij opent **{{label recording.startActivity}}**.

{{walk feed-record}}

Kies een sport uit de chips. De laatste paar die je gebruikte staan vooraan, en **{{label recording.moreSports}}** toont de volledige lijst. Een sport hoort bij een van drie modi:

- **Met gps** (afstand, snelheid en een kaart).
- **Binnen** (een trainer, een loopband, een zwembad): geen gps nodig, en de cijfers komen van sensoren als je die hebt.
- **Met de hand gelogd**: de startknop opent een formulier in plaats van een klok. De lengte die je typt eindigt op het moment dat je op **{{label recording.continue}}** tikt, dus de activiteit begint zo lang daarvoor.

Tik dan op de startknop, die de sport noemt die hij start.

Ben je nergens ingelogd, dan vraagt het opnamescherm je eerst in te loggen. Een bibliotheek met een Garmin-aanmelding, alleen bestanden of de demo kan ook opnemen. Die houden de activiteit op de telefoon, omdat Veloq hem nergens naartoe kan sturen.

## Terwijl je beweegt

Het scherm toont de klok en cijfers voor de sport, en een kaart bij een gps-activiteit. Tot je iets anders kiest, zijn dat de cijfers die je gekoppelde sensoren en de opname zelf kunnen vullen: snelheid of tempo, afstand, bewegingstijd en klim, met hartslag, vermogen en cadans erbij als een sensor ze levert. Houd een cijfer ingedrukt om te wijzigen welke er staan. Een wijziging bij een fietsactiviteit blijft bij fietsen, en runs houden hun eigen. Pauze, ronde en afronden staan op hetzelfde scherm, en een slot voorkomt dat een zak de sessie beëindigt. Vergrendel de telefoon of schakel naar een andere app en de opname gaat door. Tik op een willekeurig scherm op **{{label recording.returnToRecording}}** om terug te gaan.

[Gps en auto-pauze](../advanced/gps-and-auto-pause/) zegt hoe de positie wordt gefilterd en wanneer een stop een pauze wordt.

## Als je stopt

**{{label recording.reviewActivity}}** vult een naam in uit het tijdstip van de dag en de sport. Geef hem een type en notities. Stopte je te laat op een gps-track, tik dan op de kaart op **{{label recording.trim}}** om de uiteinden bij te knippen. Sla dan op, hervat of gooi weg.

Veloq slaat eerst op de telefoon op. De eerste keer dat een opslag kon worden geüpload vraagt het **{{label recording.autoUploadQuestionTitle}}**. **{{label recording.autoUploadQuestionUpload}}** zet automatisch uploaden aan, en **{{label recording.autoUploadQuestionKeep}}** laat je opnames op de telefoon tot je er zelf een verstuurt.

Zodra intervals.icu een upload bevestigt, leest Veloq de activiteit terug en verwijdert zijn eigen opname. Wat blijft is de gesynchroniseerde activiteit in je bibliotheek, geen tweede kopie.

## Als het wordt afgebroken

Een opname wordt een back-up gemaakt terwijl hij loopt. Herstart de telefoon of sluit het systeem Veloq af, open dan het opnamescherm en het biedt aan te hervatten. Zie [een opname hervatten](../advanced/resuming-a-recording/).
