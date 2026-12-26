---
title: Sensorer
description: At parre et pulsbælte, en effektmåler eller en kadencesensor, og hvad Veloq gør, når to af dem sender det samme.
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

En sensor giver en optagelse det, en telefon ikke kan måle: din puls, din effekt, din kadence. Veloq taler med dem over Bluetooth, så der er intet at installere på sensoren.

## Sådan parrer du en

Åbn **{{label navigation.settings}}**, og derefter **{{label sensors.title}}** under **{{label settings.groupCollects}}**.

{{walk settings-sensors}}

Væk sensoren først: tag bæltet på, eller drej pedalerne. Tryk så på **{{label sensors.scan}}**, og på **{{label sensors.pair}}** ved siden af din. Parrede sensorer forbinder igen af sig selv, når du starter en optagelse. En felt for puls, effekt eller kadence vises som standard først, når en sensor, der leverer det, er parret, og det kommer tilbage ved næste start, efter du har parret en. Du kan også trykke på sensorbrikken på optagelsesskærmen.

## Hvad den kan læse

| Sensor | Veloq optager |
|---|---|
| Puls | Puls. Ikke slag-til-slag-intervallerne. |
| Cykeleffekt | Effekt og kadence. |
| Cykelhastighed og kadence | Kadence. Ikke hjulhastighed eller distance. |
| Løbehastighed og kadence | Løbekadence og hastighed på et indendørs løb. |

Der er ingen styring af en smart trainer og ingen ANT+. En sensors batteriniveau vises én gang, når den forbinder.

## To sensorer, én måling

Hvis to sensorer sender det samme, for eksempel et bælte og et ur, der begge sender puls, optager Veloq én af dem. Tryk på linjen, der lyder "Optag puls fra", og på den anden sensors navn for at skifte.

## Når den ikke forbinder

- **Bluetooth er slået fra.** Veloq siger det og tilbyder på Android at slå det til.
- **Tilladelse.** Android 12 og nyere spørger om enheder i nærheden. Android 11 og ældre kræver lokationstilladelsen med lokation slået til, fordi det er sådan, de versioner finder Bluetooth-enheder. En iPhone spørger om Bluetooth første gang.
- **Forbundet, ingen data.** Status lyder **{{label sensors.status.noData}}** efter en kort ventetid uden måling. Hvis sensoren stadig sender sit signal, forbinder Veloq igen én gang. Nogle sensorer skal have udsendelse slået til, og beskeden siger hvilke.

En måling, der er ældre end {{fact recording.sensorStaleSeconds}} sekunder, bruges ikke længere som den aktuelle værdi, så et bælte, der falder ud, ikke ved med at vise sit sidste slag.

I demoen er sensorerne simulerede, så du kan se felterne fyldes uden noget udstyr.
