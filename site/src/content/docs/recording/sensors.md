---
title: Sensors
description: Pairing a heart rate strap, a power meter or a cadence sensor, and what Veloq does when two of them send the same thing.
sidebar:
  order: 3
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

A sensor gives a recording what a phone cannot measure: your heart rate, your power, your cadence. Veloq talks to them over Bluetooth, so there is nothing to install on the sensor.

## Pairing one

Open **{{label navigation.settings}}**, then **{{label sensors.title}}** under **{{label settings.groupCollects}}**.

{{walk settings-sensors}}

Wake the sensor first: wear the strap, or turn the cranks. Then tap **{{label sensors.scan}}**, and **{{label sensors.pair}}** beside yours. Paired sensors reconnect on their own when you start a recording. A heart rate, power or cadence tile only shows by default once a sensor that supplies it is paired, and it comes back at the next start after you pair one. You can also tap the sensor chip on the record screen.

## What it can read

| Sensor | Veloq records |
|---|---|
| Heart rate | Heart rate. Not the beat-to-beat intervals. |
| Cycling power | Power and cadence. |
| Cycling speed and cadence | Cadence. Not the wheel speed or distance. |
| Running speed and cadence | Running cadence, and speed on an indoor run. |

There is no control of a smart trainer, and no ANT+. A sensor's battery level is shown once, when it connects.

## Two sensors, one reading

If two sensors send the same thing, say a strap and a watch both sending heart rate, Veloq records one of them. Tap the line that reads "Record heart rate from" and the other sensor's name to switch.

## When it does not connect

- **Bluetooth is off.** Veloq says so, and on Android offers to turn it on.
- **Permission.** Android 12 and later asks for nearby devices. Android 11 and earlier needs the location permission, with location switched on, because that is how those versions find Bluetooth devices. An iPhone asks for Bluetooth the first time.
- **Connected, no data.** The status reads **{{label sensors.status.noData}}** after a short wait with no reading. If the sensor is still sending its signal, Veloq reconnects once. Some sensors need broadcasting turned on, and the message names which.

A reading older than {{fact recording.sensorStaleSeconds}} seconds is no longer used as the current value, so a strap that drops out does not keep showing its last beat.

In the demo, the sensors are simulated, so you can see the tiles fill without any hardware.
