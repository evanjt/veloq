---
title: "Progi i strefy"
description: "Względem jakiego FTP, tętna i tempa Veloq ocenia aktywność, skąd pochodzi każda z tych wartości i gdzie leżą granice stref."
sidebar:
  order: 4
translatedFrom: dd31a0905cee8788e40d40344ee4ecfa5ad7a8fc
claims:
  - says: A threshold is read for the day of the activity.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/fitness/sport_settings.rs#thresholds_for
  - says: The library's sources are tried in order, then the newest wellness day for resting heart rate and weight. A figure none of them gives is blank, never estimated.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/fitness/sport_settings.rs#thresholds_for
  - says: The default source order is intervals.icu, Garmin, files, the phone, Health Connect and Apple Health, and your wellness connector order comes first when you set one.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/wellness_order.rs#threshold_order
  - says: An activity's heart rate zones fall back to an assumed maximum when no source carries one.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/screens/zones.rs#DEFAULT_MAX_HR
  - says: Zone edges are the sport settings', else the defaults.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/fitness/zone_settings.rs#zone_bounds
  - says: The default power zones are percentages of FTP, with an open top zone.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/fitness/zone_settings.rs#DEFAULT_POWER_ZONE_PERCENTS
  - says: The default pace zones are percentages of threshold speed, with an open top zone.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/fitness/zone_settings.rs#DEFAULT_PACE_ZONE_PERCENTS
  - says: The default heart rate zones are fractions of maximum heart rate.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/screens/zones.rs#DEFAULT_HR_ZONE_UPPER_FRACTIONS
---

Veloq ocenia aktywność względem progów: twojego FTP dla mocy, tętna progowego i tętna maksymalnego dla tętna, tempa progowego dla tempa. Ta strona mówi, którą wartość bierze i jak z niej wycina strefy.

Wartości pochodzą z twoich źródeł. Zobaczysz je w Ustawieniach, w grupie {{label settings.groupCollects}}, w **{{label thresholds.title}}**. Ekran jest tylko do odczytu. Żeby zmienić wartość, zmień ją u źródła.

{{walk settings-thresholds}}

## Która wartość jest użyta

Wartość jest czytana dla dnia aktywności, nie dla dzisiaj. Dla jednej aktywności i jednej wartości Veloq bierze pierwsze z poniższych, które ją ma:

1. Źródła biblioteki, po kolei. Domyślna kolejność to intervals.icu, Garmin, zaimportowane pliki, telefon, Health Connect i Apple Health. Jeśli ustawisz kolejność konektorów samopoczucia, [ona idzie pierwsza](../../../sources/advanced/which-figure-wins/).
2. Najnowszy dzień samopoczucia, dla tętna spoczynkowego i wagi.

intervals.icu datuje twoje FTP, tętno progowe i tętno maksymalne według aktywności, które ocenił. Dla dnia między dwiema z nich podaje wartość z nowszej, która jest w tym dniu lub przed nim. Od swojej najnowszej wzwyż podaje ustawienia sportu. Dla dnia przed pierwszą z nich najpierw odpowiada wartość, którą inne źródło podało do tego dnia, więc starsza aktywność z Garmina albo z pliku jest oceniana względem FTP, przy którym ją zrobiono, a nie dzisiejszego.

Gdy żadne z nich go nie ma, wartość jest pusta. Veloq nie szacuje progu z twoich aktywności, więc wartość, której żadne źródło nie podaje, nigdy nie jest uzupełniana.

Strefy tętna dla aktywności bez maksimum skądkolwiek zakładają {{fact thresholds.assumedMaxHr}} bpm, a karta mówi, że tak zrobiła.

### Gdzie pokazuje się każda wartość

Każdy wiersz ekranu podaje wartość i źródło, które odpowiedziało. Gdy wartość podaje więcej niż jedno źródło, pozostałe są wymienione obok pierwszego. Wartość, której żadne źródło nie podaje, nie pokazuje liczby.

## Strefy

Granice stref pochodzą z ustawień sportu w intervals.icu, a tam, gdzie żadnych nie ustawiono, z poniższych domyślnych.

| Strefy     | Górne granice                    | Jako część         |
| ---------- | -------------------------------- | ------------------ |
| Moc        | {{fact zones.power}}, potem otwarta | FTP             |
| Tętno      | {{fact zones.heartRate}}         | Tętna maksymalnego |
| Tempo      | {{fact zones.pace}}, potem otwarte | Prędkości progowej |
