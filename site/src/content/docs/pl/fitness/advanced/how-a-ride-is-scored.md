---
title: "Jak liczy się czas w strefach"
description: "Jak Veloq liczy na telefonie czas w każdej strefie dla aktywności, której intervals.icu nie ma, i dlaczego nie wylicza obciążenia."
sidebar:
  order: 1
translatedFrom: e37dbaecff8f57929cb6c6ae3d6ae54911b5193b
claims:
  - says: Veloq works out no load, intensity, normalised power, efficiency or decoupling for an activity, and clears any an earlier version worked out.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/fitness/fitness_series.rs#clear_worked_out_figures
  - says: An activity intervals.icu serves keeps the zone times intervals.icu gave, and Veloq counts none for it.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/fitness/ride_metrics.rs#settle_zone_times
  - says: A reading is held across the gap to the next one up to a limit, and a longer gap counts as one second.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/fitness/ride_metrics.rs#held_seconds
  - says: Time in zones is counted per second, with up to seven power zones, against the zones the athlete or the sport settings gave, and power zones only with an FTP.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/fitness/ride_metrics.rs#zone_times
  - says: Normalised power for a range picked on an activity is the fourth root of the mean fourth power of a rolling mean, and a range shorter than the window has none.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/fitness/ride_metrics.rs#range_normalised_power
  - says: Older activities are counted in pages, newest first.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/fitness/ride_metrics.rs#run_pass
---

Gdy intervals.icu ma aktywność, jej obciążenie, intensywność i czasy w strefach są z intervals.icu, a Veloq pokazuje je takie, jakie są. Dla każdej innej aktywności (zaimportowanego pliku, nagrania z telefonu, aktywności z klucza Garmina) Veloq nie wylicza obciążenia, intensywności, mocy znormalizowanej, wydajności ani rozsprzężenia i pokazuje brak liczby zamiast zera. Jedno liczy sam: czas spędzony w każdej strefie. Ta strona podaje rachunek.

## Sekundy

Rejestrator może zapisywać odczyt co sekundę albo co kilka. Veloq rozkłada każdy odczyt na sekundy do następnego, więc rejestrator, który zapisuje co kilka sekund, i tak liczy je wszystkie. Przerwa dłuższa niż {{fact rideScore.holdSeconds}} sekund to przystanek rejestratora i nic z niej nie liczy się jako ruch.

## Czas w strefach

Każda sekunda mocy trafia do strefy, jest ich najwyżej {{fact rideScore.zoneSlots}}, a każda sekunda tętna do strefy tętna. Granice są twoje, jeśli je ustawiłeś, potem ustawienia sportu z intervals.icu. Strefy mocy są ustawione względem FTP, więc aktywność liczy strefy mocy tylko wtedy, gdy w jej dniu obowiązuje FTP. Aktywność bez stref i bez FTP z żadnego źródła nie ma czasów w strefach: Veloq nie wraca do własnych stref.

Skąd biorą się strefy i progi, jest na stronie [Progi i strefy](../thresholds-and-zones/).

## Moc znormalizowana dla zakresu

Gdy zaznaczysz zakres na wykresie aktywności, Veloq podaje moc znormalizowaną dla tego zakresu. Bierze średnią kroczącą mocy z {{fact rideScore.rollingSeconds}} sekund, podnosi każdą średnią do czwartej potęgi, uśrednia je, a potem wyciąga pierwiastek czwartego stopnia. Zakres krótszy niż okno jej nie ma. To liczba dla zakresu, który zaznaczyłeś, i nie trafia do żadnego obciążenia.

## Nadrabianie dużej biblioteki

Veloq liczy starsze aktywności po {{fact rideScore.pageSize}} naraz, od najnowszych, żeby telefon pozostał responsywny, gdy duża biblioteka nadrabia.
