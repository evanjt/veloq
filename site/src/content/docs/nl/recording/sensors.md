---
title: Sensoren
description: Een hartslagband, een vermogensmeter of een cadanssensor koppelen, en wat Veloq doet als twee ervan hetzelfde sturen.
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

Een sensor geeft een opname wat een telefoon niet kan meten: je hartslag, je vermogen, je cadans. Veloq praat er via Bluetooth mee, dus je hoeft niets op de sensor te installeren.

## Er een koppelen

Open **{{label navigation.settings}}**, dan **{{label sensors.title}}** onder **{{label settings.groupCollects}}**.

{{walk settings-sensors}}

Maak de sensor eerst wakker: draag de band of draai aan de trappers. Tik dan op **{{label sensors.scan}}** en op **{{label sensors.pair}}** naast de jouwe. Gekoppelde sensoren maken zelf weer verbinding als je een opname start. Een tegel voor hartslag, vermogen of cadans staat standaard pas zichtbaar als een sensor die hem levert is gekoppeld, en komt bij de volgende start na het koppelen terug. Je kunt ook op de sensorchip op het opnamescherm.

## Wat het kan lezen

| Sensor | Veloq neemt op |
|---|---|
| Hartslag | Hartslag. Niet de slag-op-slagintervallen. |
| Fietsvermogen | Vermogen en cadans. |
| Fietssnelheid en cadans | Cadans. Niet de wielsnelheid of afstand. |
| Loopsnelheid en cadans | Loopcadans, en snelheid bij een indoorloop. |

Er is geen bediening van een slimme trainer en geen ANT+. Het batterijniveau van een sensor wordt eenmaal getoond, bij het verbinden.

## Twee sensoren, één meting

Sturen twee sensoren hetzelfde, zeg een band en een horloge die allebei hartslag sturen, dan neemt Veloq er een van op. Tik op de regel "Hartslag opnemen van" en de naam van de andere sensor om te wisselen.

## Als hij niet verbindt

- **Bluetooth staat uit.** Veloq zegt het, en biedt op Android aan het aan te zetten.
- **Toestemming.** Android 12 en later vraagt om apparaten in de buurt. Android 11 en eerder heeft de locatietoestemming nodig, met locatie aan, omdat die versies zo Bluetooth-apparaten vinden. Een iPhone vraagt de eerste keer om Bluetooth.
- **Verbonden, geen gegevens.** De status luidt **{{label sensors.status.noData}}** na een korte wachttijd zonder meting. Stuurt de sensor nog zijn signaal, dan maakt Veloq eenmaal opnieuw verbinding. Sommige sensoren hebben uitzenden aan nodig, en het bericht noemt welke.

Een meting ouder dan {{fact recording.sensorStaleSeconds}} seconden wordt niet meer als huidige waarde gebruikt, zodat een band die wegvalt niet zijn laatste slag blijft tonen.

In de demo zijn de sensoren gesimuleerd, zodat je de tegels kunt zien vullen zonder hardware.
