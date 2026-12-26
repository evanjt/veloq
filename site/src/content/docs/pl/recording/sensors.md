---
title: "Czujniki"
description: "Parowanie pasa tętna, miernika mocy albo czujnika kadencji i co robi Veloq, gdy dwa z nich wysyłają to samo."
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

Czujnik daje nagraniu to, czego telefon nie zmierzy: twoje tętno, moc i kadencję. Veloq rozmawia z nimi przez Bluetooth, więc nic nie trzeba instalować na czujniku.

## Parowanie

Otwórz **{{label navigation.settings}}**, potem **{{label sensors.title}}** w sekcji **{{label settings.groupCollects}}**.

{{walk settings-sensors}}

Najpierw obudź czujnik: załóż pas albo pokręć korbami. Potem stuknij **{{label sensors.scan}}** i **{{label sensors.pair}}** obok swojego. Sparowane czujniki łączą się ponownie same, gdy zaczynasz nagrywanie. Kafel tętna, mocy albo kadencji domyślnie pokazuje się dopiero wtedy, gdy sparowany jest czujnik, który je dostarcza, i wraca przy następnym starcie po sparowaniu. Możesz też stuknąć chip czujnika na ekranie nagrywania.

## Co potrafi odczytać

| Czujnik | Veloq nagrywa |
|---|---|
| Tętno | Tętno. Nie odstępy między uderzeniami. |
| Moc w kolarstwie | Moc i kadencję. |
| Prędkość i kadencja w kolarstwie | Kadencję. Nie prędkość koła ani dystans. |
| Prędkość i kadencja w bieganiu | Kadencję biegową i prędkość na biegu w pomieszczeniu. |

Nie ma sterowania inteligentnym trenażerem ani ANT+. Poziom baterii czujnika jest pokazywany raz, gdy się łączy.

## Dwa czujniki, jeden odczyt

Jeśli dwa czujniki wysyłają to samo, powiedzmy pas i zegarek oba tętno, Veloq nagrywa jeden z nich. Stuknij linię, która czyta „Nagrywaj tętno z”, i nazwę drugiego czujnika, żeby przełączyć.

## Gdy się nie łączy

- **Bluetooth jest wyłączony.** Veloq o tym mówi, a na Androidzie oferuje włączenie.
- **Uprawnienie.** Android 12 i nowszy prosi o urządzenia w pobliżu. Android 11 i starszy potrzebuje uprawnienia do lokalizacji, z włączoną lokalizacją, bo tak te wersje znajdują urządzenia Bluetooth. iPhone prosi o Bluetooth za pierwszym razem.
- **Połączony, brak danych.** Status czyta **{{label sensors.status.noData}}** po krótkim oczekiwaniu bez odczytu. Jeśli czujnik nadal wysyła sygnał, Veloq łączy się ponownie raz. Niektóre czujniki wymagają włączenia nadawania, a komunikat mówi które.

Odczyt starszy niż {{fact recording.sensorStaleSeconds}} sekund nie jest już używany jako bieżąca wartość, więc pas, który wypada, nie pokazuje w kółko ostatniego uderzenia.

W demo czujniki są symulowane, więc możesz zobaczyć, jak kafelki się wypełniają, bez żadnego sprzętu.
