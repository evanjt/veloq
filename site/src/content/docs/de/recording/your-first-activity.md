---
title: Deine erste Aktivität
description: Eine Aufzeichnung aus der Übersicht starten, was der Bildschirm unterwegs zeigt und was damit passiert, wenn du anhältst.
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

Du brauchst weder Uhr noch Sensor, um aufzuzeichnen. Das GPS des Telefons reicht für einen Spaziergang, einen Lauf oder eine Radtour, und derselbe Bildschirm hält auch eine Einheit drinnen oder ein Tennisspiel fest.

## Loslegen

Tippe auf dem Tab **{{label navigation.feed}}** auf die runde Taste. Sie öffnet **{{label recording.startActivity}}**.

{{walk feed-record}}

Wähl eine Sportart aus den Chips. Die letzten, die du genutzt hast, stehen vorn, und **{{label recording.moreSports}}** zeigt die ganze Liste. Eine Sportart gehört zu einem von drei Modi:

- **Mit GPS** (Distanz, Geschwindigkeit und eine Karte).
- **Drinnen** (eine Rolle, ein Laufband, ein Pool): kein GPS nötig, und die Werte kommen von Sensoren, wenn du welche hast.
- **Von Hand eingetragen**: die Starttaste öffnet ein Formular statt einer Uhr. Die Dauer, die du eintippst, endet in dem Moment, in dem du **{{label recording.continue}}** tippst, die Aktivität beginnt also so lange davor.

Tippe dann auf die Starttaste, die die Sportart nennt, die sie startet.

Wenn du bei nichts angemeldet bist, bittet dich der Aufzeichnungsbildschirm, dich zuerst anzumelden. Auch eine Bibliothek mit Garmin-Anmeldung, eine nur aus Dateien oder die Demo kann aufzeichnen. Dabei bleibt die Aktivität auf dem Telefon, weil Veloq sie nirgendwohin senden kann.

## Während du unterwegs bist

Der Bildschirm zeigt die Uhr und Werte für die Sportart und bei einer GPS-Aktivität eine Karte. Solange du nichts anderes wählst, sind es die Werte, die deine gekoppelten Sensoren und die Aufzeichnung selbst füllen können: Tempo oder Geschwindigkeit, Strecke, Bewegungszeit und Anstieg, dazu Herzfrequenz, Leistung und Trittfrequenz, wenn ein Sensor sie liefert. Halte einen Wert gedrückt, um zu ändern, welche angezeigt werden. Eine Änderung bei einer Radaktivität gilt für das Radfahren, Läufe behalten ihre eigene. Pause, Runde und Beenden sind auf demselben Bildschirm, und eine Sperre verhindert, dass die Tasche die Einheit beendet. Sperr das Telefon oder wechsle zu einer anderen App, und die Aufzeichnung läuft weiter. Tippe auf einem beliebigen Bildschirm auf **{{label recording.returnToRecording}}**, um dorthin zurückzukehren.

[GPS und Auto-Pause](../advanced/gps-and-auto-pause/) erklärt, wie die Position gefiltert wird und wann aus einem Halt eine Pause wird.

## Wenn du anhältst

**{{label recording.reviewActivity}}** füllt einen Namen aus Tageszeit und Sportart aus. Gib ihr einen Typ und Notizen, Hast du bei einer GPS-Strecke zu spät angehalten, tippe auf der Karte **{{label recording.trim}}**, um die Enden zu kürzen. Speichere dann, setze fort oder verwirf.

Veloq speichert zuerst auf dem Telefon. Beim ersten Mal, wenn eine gespeicherte Aktivität hochgeladen werden könnte, fragt es **{{label recording.autoUploadQuestionTitle}}**. **{{label recording.autoUploadQuestionUpload}}** schaltet Auto-Upload ein, und **{{label recording.autoUploadQuestionKeep}}** lässt deine Aufzeichnungen auf dem Telefon, bis du selbst eine sendest.

Sobald intervals.icu einen Upload bestätigt, liest Veloq die Aktivität zurück und entfernt seine eigene Aufzeichnung. Was bleibt, ist die synchronisierte Aktivität in deiner Bibliothek, keine zweite Kopie.

## Wenn sie abgebrochen wird

Eine Aufzeichnung wird gesichert, während sie läuft. Wenn das Telefon neu startet oder das System Veloq schließt, öffne den Aufzeichnungsbildschirm, und er bietet an, fortzusetzen. Siehe [Eine Aufzeichnung fortsetzen](../advanced/resuming-a-recording/).
