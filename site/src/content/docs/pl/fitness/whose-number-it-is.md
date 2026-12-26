---
title: "Czyja to liczba"
description: "Kiedy liczba jest z intervals.icu, a kiedy Veloq policzył ją na telefonie, i czego nie dostajesz bez intervals.icu."
sidebar:
  order: 3
translatedFrom: 4a477b00ba9f695121a535293cfe95cf668e8061
claims:
  - says: Veloq works out no load, intensity, normalised power, efficiency or decoupling for an activity, and clears any an earlier version worked out.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/fitness/fitness_series.rs#clear_worked_out_figures
  - says: Veloq counts an activity's time in zones only against the zones and threshold a source gave.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/fitness/ride_metrics.rs#settle_zone_times
  - says: A library with no intervals.icu has its curves worked out by Veloq on the phone.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/fitness/curves_local.rs
  - says: Fitness, fatigue and form are the days intervals.icu served, and Veloq adds nothing to them.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/wellness.rs#wellness_days
---

Liczby treningowe są tylko tak dobre jak ich źródło, więc Veloq trzyma się jednej reguły, która tłumaczy większość tego, co widzisz na karcie {{label navigation.fitness}}.

## Reguła

Obciążenie, intensywność, kondycja, zmęczenie i forma pochodzą z intervals.icu albo są puste. Veloq nie liczy ich na telefonie. Aktywność, której intervals.icu nie ma, nie ma obciążenia, a Veloq nie pokazuje dla niej żadnej liczby, zamiast zera.

{{walk tab-fitness}}

| Twoja biblioteka | Obciążenie i intensywność | Kondycja, zmęczenie i forma | Czas w strefach | Krzywe |
| --- | --- | --- | --- | --- |
| Tylko intervals.icu | z intervals.icu | z intervals.icu | z intervals.icu | z intervals.icu |
| intervals.icu i inne źródła | z intervals.icu, gdzie ma aktywność, brak dla reszty | z intervals.icu | z intervals.icu, gdzie ma aktywność, z Veloq dla reszty | z intervals.icu, z najlepszymi wynikami innych aktywności nałożonymi na nią |
| Bez intervals.icu | brak | brak | z Veloq, względem stref ustawionych przez ciebie lub źródło | z Veloq, na telefonie |

Jeśli intervals.icu ma aktywność, jego liczby dla tej aktywności zawsze wygrywają. Veloq nigdy go nie przegłosowuje.

Veloq sam liczy czas w każdej strefie tylko tam, gdzie źródło podało strefy i, dla mocy, FTP. Bez nich aktywność nie pokazuje czasów w strefach.

## Czego nie dostajesz bez intervals.icu

Veloq nie liczy wszystkiego, co liczy intervals.icu. Bez intervals.icu w twojej bibliotece tego brakuje, a aplikacja to pomija, zamiast zgadywać:

- obciążenie, intensywność, moc znormalizowana, efektywność i rozprzężenie dla aktywności
- kondycja, zmęczenie, forma i tempo narastania
- krzywa tempa skorygowanego o nachylenie i kanał skorygowany o nachylenie w biegu
- bilans W', TRIMP, obciążenie, regeneracja tętna i pogoda
- każdy model mocy, z mocą krytyczną i W′ włącznie
- wynik snu z Apple Health albo Health Connect, bo żadne go nie daje
- bolesność, zmęczenie, stres, nastrój i motywacja

Nic z tego nie przeszkadza w korzystaniu z karty. Sumy, kalendarz, krzywe, najlepsze wysiłki i samopoczucie nadal są.

## Gdzie robi się technicznie

[Jak liczy się czas w strefach](../advanced/how-a-ride-is-scored/) i [Która liczba wygrywa](../../sources/advanced/which-figure-wins/) podają rachunki i kolejność źródeł.
