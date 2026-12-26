---
title: Din første aktivitet
description: At starte en optagelse fra feedet, hvad skærmen viser, mens du bevæger dig, og hvad der sker med den, når du stopper.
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

Du behøver hverken ur eller sensor for at optage. Telefonens GPS er nok til en gåtur, et løb eller en cykeltur, og den samme skærm logger en indendørs træning eller en omgang tennis.

## At starte

Tryk på den runde knap på fanen **{{label navigation.feed}}**. Den åbner **{{label recording.startActivity}}**.

{{walk feed-record}}

Vælg en sport blandt brikkerne. De sidste, du har brugt, står først, og **{{label recording.moreSports}}** viser hele listen. En sport hører til en af tre tilstande:

- **Med GPS** (distance, fart og et kort).
- **Indendørs** (en trainer, et løbebånd, en pool): ingen GPS nødvendig, og tallene kommer fra sensorer, hvis du har dem.
- **Logget i hånden**: startknappen åbner en formular i stedet for et ur. Den længde, du skriver, slutter i det øjeblik, du trykker på **{{label recording.continue}}**, så aktiviteten starter så længe før.

Tryk derefter på startknappen, som navngiver den sport, den starter.

Hvis du ikke er logget ind nogen steder, beder optageskærmen dig logge ind først. Et bibliotek med et Garmin-login, kun filer eller demoen kan også optage. De beholder aktiviteten på telefonen, da Veloq ikke har noget sted at sende den hen.

## Mens du bevæger dig

Skærmen viser uret og tal for sporten, og et kort til en GPS-aktivitet. Indtil du vælger andet, er tallene dem, dine parrede sensorer og selve optagelsen kan fylde: fart eller tempo, distance, bevægelsestid og stigning, med puls, effekt og kadence tilføjet, når en sensor leverer dem. Hold et tal nede for at ændre, hvilke der vises. En ændring, du laver i en cykelaktivitet, bliver ved cykling, og løb beholder deres egne. Pause, omgang og afslut ligger på samme skærm, og en lås forhindrer, at en lomme afslutter træningen. Lås telefonen eller skift til en anden app, så kører optagelsen videre. Tryk på **{{label recording.returnToRecording}}** på en vilkårlig skærm for at komme tilbage til den.

[GPS og autopause](../advanced/gps-and-auto-pause/) fortæller, hvordan positionen filtreres, og hvornår et stop bliver til en pause.

## Når du stopper

**{{label recording.reviewActivity}}** udfylder et navn ud fra tidspunktet på dagen og sporten. Giv den en type og noter. Stoppede du for sent på et GPS-spor, så tryk på **{{label recording.trim}}** på kortet for at beskære enderne. Gem, genoptag eller kassér så.

Veloq gemmer først på telefonen. Første gang et gem kunne uploades, spørger den **{{label recording.autoUploadQuestionTitle}}**. **{{label recording.autoUploadQuestionUpload}}** slår Auto-upload til, og **{{label recording.autoUploadQuestionKeep}}** lader dine optagelser blive på telefonen, til du selv sender en.

Når intervals.icu har bekræftet en upload, læser Veloq aktiviteten tilbage og fjerner sin egen optagelse. Det, der bliver, er den synkroniserede aktivitet i dit bibliotek, ikke en kopi mere.

## Hvis den bliver afbrudt

En optagelse bliver sikkerhedskopieret, mens den kører. Hvis telefonen genstarter, eller systemet lukker Veloq, kan du åbne optageskærmen, og den tilbyder at genoptage. Se [at genoptage en optagelse](../advanced/resuming-a-recording/).
