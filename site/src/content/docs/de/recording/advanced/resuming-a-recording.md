---
title: Eine Aufzeichnung fortsetzen
description: Wie oft eine laufende Aufzeichnung gespeichert wird, was passiert, wenn das Telefon Veloq mitten in der Fahrt schließt, und wie die Aktivität zurückkommt.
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

Ein Telefon kann eine App jederzeit schließen: der Energiesparmodus, ein Anruf, Speicherdruck. Veloq schreibt eine Aufzeichnung laufend mit, damit eine Aktivität dabei nicht verloren geht.

## Was wann geschrieben wird

Während du aufzeichnest, speichert Veloq die Aktivität auf dem Telefon:

- alle {{fact recording.backupSeconds}} s,
- bei jedem Zustandswechsel, also bei einer Pause, einer Fortsetzung oder einem Stopp,
- bei jeder Runde,
- und wenn die App den Bildschirm verlässt.

Der Timer hält an, wenn der Bildschirm ausgeht. Im Hintergrund schreibt jeder Stapel Positionen vom Ortungsdienst die Sicherung, und in Innenräumen jeder Sensorwert. Ein Abschuss verliert also höchstens ein Intervall der Aktivität, solange die Schreibvorgänge ankommen. Schlägt einer fehl, sagt dir der Aufzeichnungsbildschirm das, denn ab dann würde ein Abschuss alles seit dem letzten gelungenen Schreiben verlieren.

Das Intervall beträgt {{fact recording.backupSeconds}} s, weil iOS einer App nur kurz Zeit gibt, ihre Arbeit zu beenden, nachdem sie den Bildschirm verlassen hat.

{{diagram interrupted-ride-returns}}

## Wie dir die Aktivität zurückgegeben wird

Wenn du das nächste Mal den **Aufzeichnungsbildschirm** öffnest, und nur dort, fragt eine Karte über der Landkarte **{{label recording.resumePrevious}}** und sagt dazu, wann die Aktivität begonnen hat und wie viel Bewegungszeit sie hatte. Es ist eine Karte und kein Pop-up, der Bildschirm bleibt also bedienbar, während du entscheidest. Du kannst wählen:

- **{{label recording.controls.resume}}**, was die Aktivität öffnet.
- **{{label recording.resumeLater}}**, was die Frage schließt und die Aktivität behält. Beim nächsten Start wird wieder gefragt.
- **{{label recording.discard}}**, was die Sicherung löscht.

Veloq fragt nur, solange du angemeldet bist und keine andere Aufzeichnung läuft. Eine Sicherung einer Aktivität, die die Bibliothek schon hat, was heißt, dass die Aktivität vor dem Schließen der App noch gespeichert wurde, wird gelöscht statt angeboten.

## In welchem Zustand sie zurückkommt

Eine Aktivität kommt **pausiert** zurück, und die Zeit seit ihrer letzten Sicherung zählt als Pausenzeit, die Lücke wird also nicht zu deiner Bewegungszeit addiert. Zwei Fälle sind anders:

- Eine Aktivität, die **Auto-Pause** pausiert hatte, bleibt automatisch pausiert und läuft weiter, wenn du losfährst, genau wie sonst auch.
- Wenn Android Veloq nur neu startet, um einen Stapel Positionen auszuliefern, nimmt eine Aktivität, die aufgezeichnet hat, weiter auf. Du warst in Bewegung, und die Positionen tragen ihre eigenen Zeiten.

Wenn du auf Fortsetzen drückst, geht dieselbe Aktivität weiter, mit denselben Runden, denselben Datenfeldern und der Route, der du gefolgt bist.

## Dir Bescheid sagen, außerhalb der App

- **Android.** Wenn das System den Prozess beendet hat, sagt eine Benachrichtigung im Kanal **{{label recording.interruptedNotice.channel}}** **{{label recording.interruptedNotice.title}}**, und ein Tipp darauf setzt die Aufzeichnung fort.
- **iPhone.** Die Live Activity wird alle {{fact recording.liveActivityRefreshSeconds}} s aufgefrischt, solange Veloq am Leben ist. Vergehen {{fact recording.liveActivityStaleSeconds}} s ohne Auffrischung, hält die Karte ihre Uhr an. Bei einer GPS-Aktivität, deren Ortungsupdates Veloq wach halten, steht dort **{{label recording.interruptedNotice.card}}**. Bei einer Indoor-Aktivität kann Veloq auf einem gesperrten Telefon während der Aufzeichnung angehalten werden, die Karte zeigt deshalb **{{label recording.interruptedNotice.cardPaused}}** und sagt nur, dass ihre Updates pausiert haben. Eine Karte für eine Krafteinheit sagt nie, dass die Aufzeichnung gestoppt hat, denn die Engine hält die Einheit: Sie behält die Übung und den nächsten Satz und lässt nur den Pausencountdown weg. Eine Karte, die nichts sagt, würde dich zu einer App schicken, die die ganze Zeit aufgezeichnet hat, deshalb ist der Spielraum groß.
- Nachdem du eine Aktivität auf einem iPhone gestoppt hast, behält die Karte ihre Endwerte bis zu {{fact recording.liveActivityEndedMinutes}} Minuten auf dem Sperrbildschirm und zeigt **{{label recording.endedCard}}**.

## Mitten in der Fahrt abmelden

Eine Aktivität gehört der Athletin oder dem Athleten, die oder der sie gestartet hat. Wenn du dich während einer abmeldest, beendet Veloq sie und hält sie für diese Person zurück. Sie wird erst wieder angeboten, nachdem diese Person sich anmeldet, nie einem anderen Konto.
