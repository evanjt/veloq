---
title: "Krzywe mocy i tempa"
description: "Jak krzywa mocy i krzywe tempa są liczone na telefonie i co daje tylko intervals.icu."
sidebar:
  order: 3
translatedFrom: bf963e7165bb89cd6fe444861945e5130ed1754d
claims:
  - says: Veloq's own curves hold the best power at 61 durations and the best time at 20 distances.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/fitness/curves_local.rs#POWER_DURATIONS
  - says: Only the first stretch of an activity, up to a longest length, is read for the curves, and a missing reading or a gap in the clock reads as nought.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/fitness/curves_local.rs#resample_1hz
  - says: The pace chart shows D' and R² beside the model intervals.icu serves.
    proof: src/features/stats/components/PaceCurveChart.tsx
  - says: The pace curve's distances run from the shortest to the marathon.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/fitness/curves_local.rs#PACE_DISTANCES
  - says: No day's eFTP is fitted on the phone, and one an earlier version fitted is cleared.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/fitness/curves_local/daily.rs#clear_fitted_eftp
  - says: No critical power, critical speed or threshold pace is fitted on the phone, and the ones an earlier version fitted are cleared once.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/fitness/curves_local/daily.rs#clear_fitted_figures
  - says: The curves are kept for windows of seven, thirty, forty-two, ninety, a hundred and eighty and three hundred and sixty-five days, and for all time.
    proof: modules/veloqrs/rust/veloqrs/src/net/offline_prefetch.rs#CURVE_DAYS
  - says: The FTP line on the power curve is the cycling FTP the Thresholds page shows, from intervals.icu's sport settings or a file, never an estimate.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/fitness/sport_settings.rs#cycling_ftp
  - says: The chart tells you when its curve was worked out on the phone from your own activities.
    proof: src/features/stats/components/PowerCurveChart.tsx
---

Krzywa mocy odpowiada na jedno pytanie: jaką największą moc utrzymałeś przez każdą długość czasu? Krzywa tempa odpowiada na to samo dla biegania i pływania: jak szybko pokonałeś każdy dystans?

Tam, gdzie intervals.icu dostarcza krzywe, Veloq rysuje krzywe intervals.icu, z jego modelami mocy. Dla aktywności, których nie dostarcza, Veloq liczy krzywe na telefonie i mówi o tym na wykresie.

## Krzywe

Dla każdej aktywności Veloq zachowuje jej najlepsze wyniki dla {{fact curves.durations.length}} długości czasu, od najkrótszego zrywu do dwóch godzin, i dla {{fact curves.distances.length}} dystansów. Krzywa biblioteki bierze najlepszy wynik ze wszystkich aktywności w oknie. Okna to ostatnie 7, 30, 42, 90, 180 i 365 dni oraz cały czas.

Veloq czyta najwyżej {{fact curves.maxRideHours}} godzin jednej aktywności, bo więcej to nagranie, które zostało włączone. Brakujący odczyt mocy liczy się jako zero watów. Odczyt stoi za sekundy do następnego, przez przerwę, którą zegar aktywności zwykle zostawia: środkowy krok albo najdłuższy krok do dziesięciu sekund, który się powtarza, więc zegarek zapisujący tylko przy zmianie, w odstępach od jednej do ośmiu sekund, jest czytany jako ciągły. Dłuższa przerwa albo pojedynczy postój rejestratora to ubytek: liczy się jako zero watów dla mocy i kończy serię dla tętna. Dla tempa krok szybszy, niż człowiek potrafi się poruszać (12,5 m/s w biegu, 8 m/s w marszu, 4 m/s w pływaniu), to zły odczyt GPS, a wysiłek jest tam przerywany zamiast zaliczać skok. <!-- figure: the gap and speed limits in persistence/fitness/curves_local.rs -->

{{walk fitness-power-curve}}

## Modele

Veloq nie dopasowuje żadnego własnego modelu. Tam, gdzie intervals.icu dostarcza krzywą, jego modele (moc krytyczna, W′ i reszta, a dla biegania prędkość krytyczna i D′) są pokazywane tak, jak je przysłał. Krzywa policzona na telefonie pokazuje twoje najlepsze wyniki i żadnego modelu, tak samo jak krzywa dostarczona, której najlepsze wyniki przesunęły się po usunięciu intervals.icu, bo model już ich nie opisuje.

## Szacowane FTP

Na telefonie nie jest liczone żadne szacowane FTP. Dzień pokazuje wartość, którą dostarczył intervals.icu, albo żadną, a oszacowanie nigdy nie jest brane za twoje FTP. To samo dotyczy tempa progowego: odczyt to ten, który dostarczył intervals.icu.

Wersja, która sama dopasowywała te liczby, zostawiła część z nich w bibliotece. Przy następnym odświeżeniu liczb biblioteki Veloq czyści prędkości krytyczne, które sam dopasował, biorąc odczyty tempa progowego z dni, w których jest bieg albo pływanie, których intervals.icu nie dostarcza, i zostawia każdy inny odczyt.

## Linia FTP

Przerywana linia FTP na krzywej mocy jest podpisana „FTP setting”. Czyta kolarskie FTP, które pokazuje {{label thresholds.title}}, z ustawień sportu w intervals.icu albo z pliku aktywności, i nigdy oszacowanie. Wartość, którą wpiszesz w {{label thresholds.title}}, przesuwa linię tylko tam, gdzie Veloq ocenił tę aktywność. Tam, gdzie FTP dostarcza intervals.icu, nie przesuwa.

## Co zostaje przy intervals.icu

Niektóre krzywe i liczby są zawsze tylko z intervals.icu: krzywa tempa skorygowanego o nachylenie, równowaga W′, TRIMP i obciążenie (strain), odzyskiwanie tętna i dodatkowe modele mocy. Biblioteka bez intervals.icu ich nie pokazuje.
