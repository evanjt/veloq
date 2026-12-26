---
title: GPS und Auto-Pause
description: Wie oft das Telefon nach einer Position gefragt wird, welche Positionen Veloq behält, was bei Signalverlust passiert und wann sich eine Aktivität selbst pausiert.
sidebar:
  order: 1
translatedFrom: 92cd0d08883ab58c271969e4d53eb0f409b7dd02
claims:
  - says: The three presets differ in the accuracy asked of the phone and the time between fixes, and none has a distance filter.
    proof: src/features/recording/lib/gpsConfig.ts#GPS_MODE_OPTIONS
  - says: A fix less accurate than the accuracy filter is dropped, and a fix with no accuracy figure is kept.
    proof: src/features/recording/lib/gpsQuality.ts#gpsFixKept
  - says: The accuracy filter and the auto-pause settings have a range the athlete may set them within.
    proof: src/features/recording/stores/RecordingPreferencesStore.ts#ACCURACY_REJECT_BOUNDS_M
  - says: A fix dated before the activity began, or not newer than the last one kept, is dropped.
    proof: src/features/recording/stores/RecordingStore.ts#addGpsPoint
  - says: A jump implying more than a ceiling speed for the sport is refused, and after a number of fixes that agree with each other the track continues from the new place, adding no distance across the jump.
    proof: src/features/recording/stores/RecordingStore.ts#REANCHOR_AFTER
  - says: The ceiling is set by the sport's family, and a sport outside running and walking takes the cycling ceiling.
    proof: src/features/recording/lib/sportCategoryDetector.ts#getMaxPlausibleSpeed
  - says: Distance is the sum of the straight-line steps between kept fixes, and speed is a step over its time.
    proof: src/features/recording/stores/RecordingStore.ts#addGpsPoint
  - says: Elevation gain on the live tile is worked from the mean of three readings and counts a climb once it clears a margin, while the review, the saved recording and the uploaded file read the engine's own figure.
    proof: src/features/recording/lib/elevationChange.ts#ELEVATION_GAIN_HYSTERESIS_M
  - says: With no fix since the activity began, a banner shows after one wait and takes its buttons after a longer one, unless the approximate-grant banner was shown first. None of them is a dialog. A signal lost later shows the banner only.
    proof: src/features/recording/hooks/useGpsSessionEffect.ts#useGpsSessionEffect
  - says: A refused location permission pauses the activity, and an approximate grant drops every fix.
    proof: src/features/recording/hooks/useGpsSessionEffect.ts#showApproximateLine
  - says: Auto-pause is on by default, runs only in GPS mode, and its stop speed depends on the sport's family.
    proof: src/features/recording/lib/sportCategoryDetector.ts#DEFAULT_AUTO_PAUSE_KMH
  - says: A sport outside cycling and running takes the walking stop speed.
    proof: src/features/recording/lib/sportCategoryDetector.ts#autoPauseCategory
  - says: Auto-pause waits a set time below the stop speed and resumes only at a higher speed, so noise around the threshold does not flap it.
    proof: src/features/recording/lib/autoPause.ts#RESUME_HYSTERESIS_FACTOR
  - says: Auto-pause cannot engage before the first movement.
    proof: src/features/recording/lib/autoPause.ts#createAutoPauseDetector
  - says: An auto-pause is dated back to when the stop began.
    proof: src/features/recording/lib/manualPause.ts#evaluateAutoPause
  - says: A pause made by hand is never ended by auto-pause, and turning auto-pause off during one makes it a pause of your own.
    proof: src/features/recording/lib/manualPause.ts#buildAutoPauseDetector
---

Eine GPS-Aktivität ist eine Liste von Positionen, jede mit einer Uhrzeit und meist einer Genauigkeit. Diese Seite sagt, wie oft Veloq danach fragt, welche es behält und wann aus einem Halt eine Pause wird.

Das meiste davon stellst du unter **{{label recording.settings}}** ein, in den Gruppen **{{label recording.settingsGps}}** und **{{label recording.settingsAutoPause}}**. Der Genauigkeitsfilter, die Auto-Pause-Verzögerung und die Geschwindigkeitsschwellen liegen hinter einer Zeile am Ende der Seite, **{{label recording.fineTuning}}**, die **{{label recording.fineTuningDefault}}** zeigt, bis du eines davon änderst.

## Wie oft das Telefon gefragt wird

**{{label recording.gpsMode}}** wählt eine von drei Voreinstellungen. Jede legt fest, mit welcher Genauigkeit der Ortungsdienst des Telefons arbeiten soll und wie lange zwischen zwei Positionen gewartet wird.

| Voreinstellung | Vom Telefon verlangte Genauigkeit | Zeit zwischen Positionen |
|---|---|---|
| {{label recording.gpsModes.high}} (Standard) | Das Beste, was die Plattform für Navigation bietet | {{fact recording.gpsIntervals.high}} s |
| {{label recording.gpsModes.balanced}} | Hoch | {{fact recording.gpsIntervals.balanced}} s |
| {{label recording.gpsModes.batterySaver}} | Ausgewogen | {{fact recording.gpsIntervals.batterySaver}} s |

Keine davon filtert nach Distanz, das Telefon liefert also in jedem Intervall eine Position, ob du dich bewegt hast oder nicht. Auto-Pause und die Signalüberwachung brauchen diese Positionen, und ein Distanzfilter würde im Stehen keine schicken.

## Welche Positionen behalten werden

Eine Position wird verworfen, wenn sie:

- **Zu ungenau** ist. Ungenauer als der **{{label recording.accuracyFilter}}**, der bei {{fact recording.accuracyDefaultMetres}} m liegt, bis du ihn änderst. Du kannst ihn von {{fact recording.accuracyBoundsMetres.min}} bis {{fact recording.accuracyBoundsMetres.max}} m einstellen, in Schritten von 5 m, oder 15 ft, wenn du imperiale Einheiten benutzt. <!-- figure: the stepper's step in src/features/recording/screens/RecordingSettingsScreen.tsx, ACCURACY_SCALE, which no constant of the recording code owns --> Eine Position ohne Genauigkeitsangabe wird behalten, denn nichts sagt, dass sie ungenau wäre. Eine Position, die besser ist als {{fact recording.gpsGoodMetres}} m, zählt in der Signalanzeige als gut.
- **Vor dem Beginn der Aktivität datiert** ist, also eine Position, die das Telefon von früher oder von woanders im Gedächtnis hatte.
- **Nicht neuer als die zuletzt behaltene** ist. Die Vordergrundüberwachung und die Hintergrundaufgabe können beide rund um den Moment liefern, in dem die App den Bildschirm verlässt, und nur die neuere wird benutzt.
- **Zu weit weg, um wahr zu sein.** Siehe den nächsten Abschnitt.

### Der Sprungwächter

Ein Sprung zwischen zwei Positionen, der mehr als eine Höchstgeschwindigkeit bedeutet, ist GPS-Rauschen, ein Abprallen von einer Wand oder eine erste Position, die in der falschen Straße gelandet ist, und wird abgelehnt. Die Höchstgeschwindigkeit richtet sich nach der Sportart.

| Sportfamilie | Höchstgeschwindigkeit |
|---|---|
| Radfahren und jede Sportart, die weder Laufen noch Gehen ist | {{fact recording.teleportMetresPerSecond.cycling}} m/s |
| Laufen | {{fact recording.teleportMetresPerSecond.running}} m/s |
| Gehen | {{fact recording.teleportMetresPerSecond.walking}} m/s |

Wenn {{fact recording.reanchorFixes}} abgelehnte Positionen hintereinander zueinander passen, war die erste Position die falsche. Die Spur geht dann vom neuen Ort aus weiter und fügt über den Sprung hinweg keine Distanz hinzu, wie bei jeder Lücke.

### Distanz, Geschwindigkeit und Höhenmeter

Die Distanz ist die Summe der geraden Schritte zwischen behaltenen Positionen. Die Geschwindigkeit auf dem Bildschirm ist dieser Schritt geteilt durch seine Zeit. Die Höhenmeter auf der Live-Kachel sind der Mittelwert aus drei Höhenmessungen, und ein Anstieg oder Abstieg zählt, sobald er {{fact recording.elevationGainMetres}} m vom zuletzt gezählten Stand entfernt ist. Der Rückblick, die gespeicherte Aufzeichnung und die hochgeladene Datei benutzen für die Höhenmeter stattdessen den Wert der Engine, die Live-Kachel kann also etwas anders lesen als die fertige Ausfahrt.

## Wenn das Signal weg ist

Veloq achtet auf Lücken in den Positionen.

- **Eine Aktivität, die seit ihrem Beginn noch keine Position hatte**, zeigt nach {{fact recording.gpsWarningSeconds}} s ein Banner, und nach {{fact recording.gpsAlertSeconds}} s bekommt das Banner Schaltflächen: **{{label recording.gpsAlertStop}}** und eine Aktion, die der Ursache nachgeht: die Einstellungen des Telefons öffnen, die Ortung einschalten oder genauen Standort erlauben. Es nennt die Ursache, wenn es sie kennt: Ortung am Telefon ausgeschaltet oder nur ungefährer Standort erlaubt. Es sitzt oben auf dem Aufzeichnungsbildschirm und verdeckt ihn nie, sodass die Aktivität sichtbar und **{{label recording.controls.pause}}** in Reichweite bleibt. Schließ es, um ohne GPS weiterzumachen. Ist nur der ungefähre Standort erlaubt, wird dieses Banner stattdessen gleich zu Beginn gezeigt, und das spätere wird nicht wiederholt.
- **Ein Signal, das später in der Aktivität verloren geht**, zeigt das Banner nach {{fact recording.gpsWarningSeconds}} s ohne Position, aber keine Meldung. Das Banner verschwindet, sobald wieder eine Position kommt.

Eine verweigerte Ortungsberechtigung pausiert die Aktivität. Bei einer ungefähren Freigabe wird jede Position verworfen, weil ein ungefährer Standort zu grob ist, um eine Spur zu zeichnen. Android kann die Ortung einschalten oder die Freigabe erweitern, ohne die App zu verlassen. iOS kann nur seine eigenen Einstellungen öffnen.

## Auto-Pause

Auto-Pause ist standardmäßig an und funktioniert nur bei einer GPS-Aktivität. Sie hält die Uhr an, wenn du dich nicht bewegst, und startet sie wieder, wenn du dich bewegst.

{{diagram auto-pause-decides}}

### Was als Halt zählt

Die Haltegeschwindigkeit hängt von der Sportfamilie ab. Öffne **{{label recording.fineTuning}}** und ändere sie unter **{{label recording.settingsAutoPauseThreshold}}**, von {{fact recording.autoPauseSpeedBoundsKmh.min}} bis {{fact recording.autoPauseSpeedBoundsKmh.max}} km/h.

| Sportfamilie | Haltegeschwindigkeit |
|---|---|
| Radfahren | unter {{fact recording.autoPauseKmh.cycling}} km/h |
| Laufen | unter {{fact recording.autoPauseKmh.running}} km/h |
| Gehen und jede andere Sportart | unter {{fact recording.autoPauseKmh.walking}} km/h |

Eine Sportart, die weder Radfahren noch Laufen ist, bekommt den niedrigsten Wert. Zu hoch angesetzt, würde eine Haltegeschwindigkeit echte Bewegung aus einem Durchschnitt herausschneiden. Zu niedrig angesetzt, bliebe nur Drift übrig.

### Wie lange, und wie es weitergeht

- Die Geschwindigkeit muss für die **{{label recording.autoPauseDelay}}** unter der Haltegeschwindigkeit bleiben, standardmäßig {{fact recording.autoPauseWaitSeconds}} s, einstellbar von {{fact recording.autoPauseWaitBoundsSeconds.min}} bis {{fact recording.autoPauseWaitBoundsSeconds.max}} s.
- Sie greift nie vor deiner ersten Bewegung. Wer am Start noch einklickt, wird nicht pausiert.
- Die Pause wird auf den Moment zurückdatiert, in dem du angehalten hast, nicht auf den, in dem Veloq es bemerkt hat, die Wartezeit zählt also nicht als Bewegungszeit.
- Sie endet, wenn du das {{fact recording.autoPauseResumeFactor}}-Fache der Haltegeschwindigkeit erreichst. Der Abstand zwischen beiden sorgt dafür, dass Geschwindigkeitsrauschen um die Schwelle die Aktivität nicht immer wieder pausiert und fortsetzt.
- Eine Pause, die du selbst gemacht hast, wird nie für dich beendet. Nur eine Pause, die Auto-Pause gemacht hat, endet, wenn du losfährst.
- Wenn du Auto-Pause ausschaltest, während sie dich pausiert hat, wird diese Pause zu deiner eigenen und endet, wenn du **{{label recording.controls.resume}}** drückst.
