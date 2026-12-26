---
title: Grenzen
description: Was die Aufzeichnung nicht tut, welche Zahlen ihr Grenzen setzen und wo der Live-Bildschirm und die gespeicherte Aktivität voneinander abweichen können.
sidebar:
  order: 5
translatedFrom: 642bcc849ad7fe968f5bda362e67c98662c71a09
claims:
  - says: Laps are made by hand, from the Lap button or the Android notification, and a split banner is not a lap.
    proof: src/features/recording/hooks/useKmSplitBannerEffect.ts
  - says: A screen reader reads the notices and the split banner, and Veloq speaks nothing of its own.
    proof: src/features/recording/components/StatusSlot.tsx
  - says: Sensor readings older than a set time are not recorded, and in the file a gap is written as no reading, never as zero.
    proof: src/features/recording/lib/sensorSamples.ts#SENSOR_STALE_MS
  - says: An indoor activity's distance comes only from a running foot pod.
    proof: src/features/recording/stores/RecordingStore.ts
  - says: The wheel readings of a speed and cadence sensor are read and dropped, so only its cadence is recorded.
    proof: src/features/sensors/lib/sensorManager.ts
  - says: Activity uploads go to intervals.icu only.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/ride_uploads.rs#INTERVALS
  - says: A failed upload is tried a set number of times in all with a doubling wait, and the queue looks again at a set interval at rest.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/ride_uploads.rs#MAX_AUTO_RETRIES
  - says: The phone's recording and file are removed once the upload is confirmed and read back.
    proof: modules/veloqrs/rust/veloqrs/src/net/upload_recording/owed.rs
  - says: An import of a workout file is refused above a number of played steps.
    proof: modules/veloqrs/rust/veloqrs/src/fit/workout.rs#MAX_PLAYED
  - says: Warm-up sets stay out of the file and the summary.
    proof: modules/veloqrs/rust/veloqrs/src/strength/summary.rs
  - says: A route to follow comes from the athlete's own saved routes, and a section cannot be followed.
    proof: src/features/recording/hooks/useNearbyRouteOverlay.ts
  - says: Starting from outside the app opens it ready, and Start is still pressed by the athlete.
    proof: src/features/recording/lib/armCountdown.ts
---

Das sind die Ränder der Aufzeichnung, wie sie heute ist, aufgeschrieben, damit du nicht nach etwas suchst, das es nicht gibt.

## Was sie nicht tut

- **Sie spricht nicht.** Es gibt kein Sprachcoaching. Ein Screenreader liest die Hinweise, das Split-Banner und Beginn und Ende einer Pause vor, und Veloq sagt von sich aus nichts.
- **Sie macht keine Runden von selbst.** Eine Runde kommt von der Taste **Runde** oder von der Android-Benachrichtigung. Das Split-Banner, das jeden Kilometer oder jede Meile zeigt, ist keine Runde und wird nicht in die Datei geschrieben.
- **Sie folgt keinem Abschnitt.** Nur deinen eigenen gespeicherten Routen kann man folgen.
- **Sie startet nicht von selbst von außerhalb der App.** Die Schnellaktionen des Symbols, die Kachel in den Schnelleinstellungen, ein Kurzbefehl und eine Widget-Taste öffnen Veloq mit der gewählten Sportart, und du drückst trotzdem selbst auf Start. Ein Tipper in der Hosentasche zeichnet deshalb nichts auf.
- **Sie lädt nirgendwohin hoch außer zu intervals.icu.** Nichts wird in Garmin, Apple Health oder Health Connect geschrieben.
- **Sie nimmt die Geschwindigkeit nicht von einem Radsensor.** Ein Geschwindigkeits- und Trittfrequenzsensor liefert seine Trittfrequenz. Seine Radwerte werden gelesen und verworfen.
- **Sie gibt einer Indoor-Aktivität keine Distanz**, es sei denn, ein Lauf-Fußsensor schickt eine. Eine Ausfahrt auf dem Trainer hat keine.
- **Sie steuert keinen Smart Trainer**, und sie zeichnet weder Herzschlagintervalle auf noch die Herzfrequenz auf dem Sperrbildschirm.
- **Sie hat keine eigenen Übungen** in einer Krafteinheit, und eine gespeicherte Einheit lässt sich am Telefon weder umbenennen noch löschen. Das machst du im verknüpften Browser.

## Zahlen, die ihr Grenzen setzen

- Ein Sensorwert, der älter als {{fact recording.sensorStaleSeconds}} s ist, wird nicht aufgezeichnet. In der Datei wird eine Lücke als „kein Wert“ geschrieben, nie als null.
- Der Import einer Workout-Datei wird oberhalb von {{fact recording.workoutImportMaxSteps}} abgespielten Schritten abgelehnt, nachdem ihre Wiederholungen ausgeschrieben sind.
- Ein fehlgeschlagener Upload wird insgesamt {{fact recording.uploadRetries}}-mal versucht. Die Wartezeit zwischen den Versuchen beginnt bei {{fact recording.uploadBackoffSeconds}} s, verdoppelt sich mit jedem Fehlschlag und wächst nicht über {{fact recording.uploadBackoffCapMinutes}} Minuten hinaus. In Ruhe schaut die Warteschlange alle {{fact recording.uploadRestMinutes}} Minuten wieder nach. Danach wartet die Aktivität auf **Hochladen** in Meine Aufzeichnungen. Eine Aktivität, die intervals.icu ablehnt, bleibt erhalten und sagt das auch.
- Die Kopie einer Aktivität auf dem Telefon verschwindet, sobald der Upload bestätigt ist, nämlich wenn Veloq die hochgeladene Aktivität zurückgelesen hat. Die Aktivität bleibt in der Bibliothek als die synchronisierte Aktivität.

## Wo der Live-Bildschirm und die gespeicherte Aktivität abweichen können

- Die Höhenmeter auf der Live-Kachel werden Messwert für Messwert berechnet. Der Rückblick, die gespeicherte Aufzeichnung und die hochgeladene Datei benutzen den Wert der Engine.
- Aufwärmsätze sind auf dem Live-Bildschirm, aber nicht in der Datei oder der Zusammenfassung.
- Eine Krafteinheit-Datei und ein Upload folgen denselben Regeln wie bei einer Aktivität.
