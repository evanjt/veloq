---
title: "Progi i profil"
description: "Skąd pochodzą twoje FTP, tętna i strefy, czyja liczba się liczy i co się pokazuje, gdy nikt żadnej nie podał."
sidebar:
  order: 7
translatedFrom: 4c595938091e3d8244fb5544c01a945bff95b278
claims:
  - says: A threshold is read for the day of the activity.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/fitness/sport_settings.rs#thresholds_for
  - says: A figure no source gives is blank, never estimated.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/fitness/sport_settings.rs#thresholds_for
  - says: Zone edges are the sport settings', else the defaults.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/fitness/zone_settings.rs#zone_bounds
  - says: The Thresholds and profile screen is a row in Settings.
    proof: src/features/settings/screens/SettingsTabScreen.tsx
  - says: An activity's time in each zone is counted against the zones cut from the thresholds.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/fitness/ride_metrics.rs#settle_zone_times
---

Twoje aktywności są oceniane względem twoich progów: mocy, tętna albo tempa, które mógłbyś utrzymać przez około godzinę. Ustaw je mniej więcej dobrze, a twoje obciążenie, strefy i forma będą coś znaczyć.

Veloq bierze je z twoich źródeł. Nie wpisujesz ich w Veloq. Otwórz **{{label thresholds.title}}** z Ustawień, w sekcji **{{label settings.groupCollects}}**, żeby zobaczyć każdą wartość i skąd pochodzi. Dojdziesz tam też z pustej karty progu w Trendach i z notatki przy strefach tętna aktywności, która prosi o twoje maksimum.

{{walk settings-thresholds}}

Otwórz **{{label thresholds.changes.title}}** u góry strony, żeby zobaczyć datowaną listę każdej zmiany twojego FTP, tętna progowego, tętna maksymalnego i tempa progowego, pogrupowaną według sportu i od najnowszej. Zmiana otwiera aktywność, która jako pierwsza ją niosła. Gdy niektóre aktywności nie są pobrane, lista mówi, że wcześniejszych zmian może brakować.

Pierwsza aktywność oceniona względem zmienionego FTP, tętna progowego albo tętna maksymalnego mówi o tym pod **{{label activity.places.changes.scored.title}}** w arkuszu **{{label activity.places.title}}**. Podaje wartość i tę przed nią, i nic więcej.

## Co na niej jest

- **{{label thresholds.profileHeading}}:** imię, płeć, data urodzenia, waga i tętno spoczynkowe.
- **Dni kondycji i zmęczenia,** z intervals.icu, gdzie je ma. [Czytanie kondycji, zmęczenia i formy](../fitness-fatigue-and-form/) mówi, co robią.
- **Dla kolarstwa, biegania i pływania:** FTP, tętno progowe, tętno maksymalne i tempo progowe.
- **Granice stref** dla mocy, tętna i tempa.

Każdy wiersz pokazuje swoją wartość, a pod nią linię, która nazywa źródło, na przykład {{label thresholds.profileSource.intervals}}. Wartość, którą podaje też inne źródło, jest wymieniona obok pierwszej.

## Zmiana wartości

Zmień ją u źródła, na przykład w intervals.icu albo Garminie. Veloq odczyta nową liczbę przy następnej synchronizacji.

## Czyja liczba się liczy

Dla aktywności z danego dnia Veloq bierze pierwszą z tych, które ma:

1. Źródło, w kolejności: intervals.icu, Garmin, pliki aktywności, telefon, Health Connect, Apple Health. [Która liczba wygrywa](../../sources/advanced/which-figure-wins/) mówi, jak zmienić kolejność.
2. Dla tętna spoczynkowego i wagi najnowszy dzień samopoczucia.

## Gdy nikt żadnej nie podał

Bez żadnej z nich liczba jest pusta. Veloq nie szacuje progu z twoich aktywności. Wiersz bez liczby nie pokazuje wartości ani linii źródła.

Próg daje jednak czas w strefach: czas aktywności w każdej strefie jest liczony względem stref wyciętych z niego. Obciążenie nie pochodzi z progu. Jest z intervals.icu, więc aktywność, której intervals.icu nie ma, nie pokazuje obciążenia, a nie zgadnięte.

## Strefy

Strefy są domyślnie wycinane z twoich progów: moc z twojego FTP, tętno z twojego maksimum, tempo z twojego progu. Granice stref pochodzą z ustawień sportu w intervals.icu. Tam, gdzie żadnych nie ustawiono, Veloq używa swoich domyślnych. Aktywność, która już niesie strefy z intervals.icu, je zachowuje.

[Progi i strefy](../advanced/thresholds-and-zones/) podają domyślne granice i pełną kolejność.
