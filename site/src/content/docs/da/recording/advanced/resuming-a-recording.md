---
title: At genoptage en optagelse
description: Hvor ofte en optagelse i gang gemmes, hvad der sker, når telefonen lukker Veloq midt på turen, og hvordan aktiviteten kommer tilbage.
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

En telefon kan lukke en app når som helst: batterisparetilstand, et opkald, hukommelsespres. Veloq skriver en optagelse ned undervejs, så en aktivitet ikke går tabt, når det sker.

## Hvad der skrives, og hvornår

Mens du optager, gemmer Veloq aktiviteten på telefonen:

- hvert {{fact recording.backupSeconds}}. sekund,
- ved hver ændring af tilstand, altså en pause, en genoptagelse eller et stop,
- ved hver runde,
- og når appen forlader skærmen.

Timeren stopper, når skærmen gør. Uden for forgrunden skriver hver portion positioner fra lokationstjenesten sikkerhedskopien, og indendørs gør hver sensormåling det. En lukning mister derfor højst ét interval af aktiviteten, så længe skrivningerne lander. Mislykkes en, siger optageskærmen det, da en lukning fra da af ville miste alt siden den sidste skrivning, der landede.

Intervallet er {{fact recording.backupSeconds}} s, fordi iOS giver en app kort tid til at gøre sit arbejde færdigt, efter den forlader skærmen.

{{diagram interrupted-ride-returns}}

## Hvordan aktiviteten tilbydes igen

Næste gang du åbner **optageskærmen**, og kun der, spørger et kort over kortet **{{label recording.resumePrevious}}** og siger, hvornår aktiviteten startede, og hvor megen bevægelsestid den havde. Det er et kort og ikke en pop-up, så skærmen kan bruges, mens du beslutter dig. Du får tilbudt:

- **{{label recording.controls.resume}}**, som åbner aktiviteten.
- **{{label recording.resumeLater}}**, som lukker spørgsmålet og beholder aktiviteten. Næste opstart spørger igen.
- **{{label recording.discard}}**, som sletter sikkerhedskopien.

Veloq spørger kun, mens du er logget ind, og ingen anden optagelse er i gang. En sikkerhedskopi af en aktivitet, biblioteket allerede har, hvilket betyder, at aktiviteten nåede at blive gemt, før appen lukkede, slettes i stedet for at blive tilbudt.

## I hvilken tilstand den kommer tilbage

En aktivitet kommer tilbage **på pause**, og tiden siden dens sidste gemning tælles som pausetid, så hullet ikke lægges til din bevægelsestid. To tilfælde er anderledes:

- En aktivitet, som **autopause** havde sat på pause, forbliver autopauset og genoptages, når du tager af sted, ligesom den ville have gjort.
- Når Android starter Veloq igen kun for at levere en portion positioner, bliver en aktivitet, der optog, ved med at optage. Du var i bevægelse, og positionerne har deres egne tidspunkter.

Når du trykker på Genoptag, fortsætter den samme aktivitet med de samme runder, de samme datafelter og den rute, du fulgte.

## At fortælle dig det uden for appen

- **Android.** Hvis systemet dræbte processen, siger en notifikation på kanalen **{{label recording.interruptedNotice.channel}}** **{{label recording.interruptedNotice.title}}**, og at et tryk på den genoptager.
- **iPhone.** Live Activity opdateres hvert {{fact recording.liveActivityRefreshSeconds}}. sekund, mens Veloq er i live. Går der {{fact recording.liveActivityStaleSeconds}} s uden en opdatering, stopper kortet sit ur. På en GPS-aktivitet, hvis lokationsopdateringer holder Veloq vågen, står der **{{label recording.interruptedNotice.card}}**. På en indendørsaktivitet kan Veloq blive sat i dvale på en låst telefon, mens den optager, så kortet siger **{{label recording.interruptedNotice.cardPaused}}** og siger kun, at dets opdateringer holdt pause. Et løftekort siger aldrig, at optagelsen stoppede, da motoren holder løftet: den beholder øvelsen og det næste sæt og dropper kun nedtællingen af hvilen. Et kort, der intet sagde, ville sende dig til en app, der havde optaget hele tiden, så marginen er bred.
- Når du stopper en aktivitet på en iPhone, beholder kortet sine endelige tal på låseskærmen i op til {{fact recording.liveActivityEndedMinutes}} minutter og siger **{{label recording.endedCard}}**.

## At logge ud midt på turen

En aktivitet tilhører den atlet, der startede den. Hvis du logger ud under en, stopper Veloq den og holder den til den atlet. Den tilbydes først igen, når den atlet logger ind, aldrig til en anden konto.
