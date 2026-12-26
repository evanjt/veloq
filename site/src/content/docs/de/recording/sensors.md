---
title: Sensoren
description: Einen Brustgurt, einen Leistungsmesser oder einen Trittfrequenzsensor koppeln, und was Veloq tut, wenn zwei dasselbe senden.
sidebar:
  order: 3
translatedFrom: f0424948bdaef00960911befd0d60ee145959844
claims:
  - says: Veloq reads heart rate, cycling power, cycling speed and cadence, and running speed and cadence sensors over Bluetooth LE.
    proof: src/features/sensors/lib/gatt.ts
  - says: The wheel speed and distance of a cycling speed and cadence sensor are not recorded.
    proof: src/features/sensors/lib/sensorManager.ts
  - says: A sensor that is connected and sends nothing is flagged, and one fresh reconnect is tried while the sensor is still sending its signal.
    proof: src/features/sensors/lib/connectionHealth.ts
  - says: When two sensors send the same kind of reading, one is recorded, and the athlete picks which.
    proof: src/features/sensors/lib/sensorSource.ts
  - says: A reading older than a few seconds is no longer used as the current value.
    proof: src/features/recording/lib/sensorSamples.ts
  - says: The demo has simulated heart rate, power and cadence sensors.
    proof: src/features/sensors/lib/simulatedSensors.ts
---

Ein Sensor gibt einer Aufzeichnung, was ein Telefon nicht messen kann: deine Herzfrequenz, deine Leistung, deine Trittfrequenz. Veloq spricht mit ihnen über Bluetooth, du musst also nichts auf dem Sensor installieren.

## Einen koppeln

Öffne **{{label navigation.settings}}**, dann **{{label sensors.title}}** unter **{{label settings.groupCollects}}**.

{{walk settings-sensors}}

Weck zuerst den Sensor auf: leg den Gurt an oder dreh die Kurbeln. Tippe dann auf **{{label sensors.scan}}** und neben deinem Sensor auf **{{label sensors.pair}}**. Gekoppelte Sensoren verbinden sich von selbst wieder, wenn du eine Aufzeichnung startest. Eine Kachel für Herzfrequenz, Leistung oder Trittfrequenz erscheint standardmäßig erst, wenn ein Sensor gekoppelt ist, der sie liefert, und sie kommt beim nächsten Start nach dem Koppeln zurück. Du kannst auch auf den Sensor-Chip im Bildschirm zum Aufzeichnen.

## Was er lesen kann

| Sensor | Veloq zeichnet auf |
|---|---|
| Herzfrequenz | Herzfrequenz. Nicht die Abstände von Schlag zu Schlag. |
| Radleistung | Leistung und Trittfrequenz. |
| Radgeschwindigkeit und Trittfrequenz | Trittfrequenz. Nicht die Radgeschwindigkeit oder die Distanz. |
| Laufgeschwindigkeit und Schrittfrequenz | Laufschrittfrequenz und bei einem Lauf in der Halle die Geschwindigkeit. |

Veloq steuert keinen Smart Trainer, und ANT+ gibt es nicht. Der Akkustand eines Sensors wird einmal angezeigt, wenn er sich verbindet.

## Zwei Sensoren, ein Messwert

Senden zwei Sensoren dasselbe, etwa ein Gurt und eine Uhr beide die Herzfrequenz, zeichnet Veloq nur einen davon auf. Tippe auf die Zeile „Herzfrequenz von … aufzeichnen“ und auf den Namen des anderen Sensors, um zu wechseln.

## Wenn er sich nicht verbindet

- **Bluetooth ist aus.** Veloq sagt das und bietet unter Android an, es einzuschalten.
- **Berechtigung.** Android 12 und neuer fragt nach Geräten in der Nähe. Android 11 und älter braucht die Standortberechtigung bei eingeschaltetem Standort, weil diese Versionen so Bluetooth-Geräte finden. Ein iPhone fragt beim ersten Mal nach Bluetooth.
- **Verbunden, keine Daten.** Der Status zeigt **{{label sensors.status.noData}}**, nachdem eine Weile kein Messwert kam. Sendet der Sensor sein Signal noch, verbindet Veloq sich einmal neu. Bei manchen Sensoren muss das Senden eingeschaltet werden, und die Meldung nennt, bei welchen.

Ein Messwert, der älter als {{fact recording.sensorStaleSeconds}} Sekunden ist, wird nicht mehr als aktueller Wert verwendet, damit ein Gurt, der ausfällt, nicht seinen letzten Schlag weiter anzeigt.

In der Demo sind die Sensoren simuliert, du kannst also zusehen, wie sich die Kacheln füllen, ohne jede Hardware.
