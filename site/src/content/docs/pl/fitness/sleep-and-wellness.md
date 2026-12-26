---
title: "Sen i samopoczucie"
description: "Skąd pochodzą twoje HRV, tętno spoczynkowe, sen, waga, kroki i liczby Garmina, jak wygładzane są linie trendu i jak wybrać źródło."
sidebar:
  order: 5
translatedFrom: a5a39684936f3d5857434f4f8e4d22ab82a533f0
claims:
  - says: The wellness card charts five measures, HRV, resting heart rate, sleep, sleep score and weight.
    proof: src/features/wellness/components/WellnessTrendsChart.tsx
  - says: The card also draws steps, VO2max, body fat, Body Battery, Garmin stress, respiration and pulse ox, each only when a day holds it.
    proof: src/features/wellness/components/WellnessTrendsChart.tsx#EXTRA_FIGURES
  - says: A day selected on the activity calendar lists the same extra figures after the logged values.
    proof: src/features/fitness/lib/calendarDayReadout.ts#LOGGED_ORDER
  - says: The card is absent when no source gives wellness.
    proof: src/features/wellness/hooks/useHasWellnessSource.ts
  - says: The wellness order screen offers each connector Up and Down, and a way to take wellness from one only.
    proof: src/features/settings/components/WellnessConnectorOrder.tsx
  - says: Each wellness figure is taken from the first source in the order that has it.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/wellness_resolve.rs#resolve_day
  - says: HRV measured by different methods is labelled and never mixed in one trend.
    proof: src/features/wellness/lib/wellnessSourceCopy.ts
  - says: Smoothing offers Auto and a choice of window, and Auto widens with the range.
    proof: src/shared/math/smoothing.ts
---

Pod wykresem kondycji jest karta o tym, jak radzi sobie twoje ciało: **{{label metrics.hrv}}**, **{{label wellness.restingHR}}**, **{{label wellness.sleep}}**, **{{label wellness.sleepScore}}** i **{{label wellness.weight}}**.

{{walk fitness-wellness}}

Jeśli nic nie daje Veloq danych o samopoczuciu, karty w ogóle nie ma. Wybierz zakres, a każdy wiersz pokaże dla niego minimum, maksimum i średnią. Przeciągnij, żeby odczytać dzień.

## Skąd pochodzi każda liczba

Samopoczucie mogą dostarczać cztery rzeczy: intervals.icu, połączenie z Garminem, Health Connect na Androidzie i Apple Health na iPhonie i iPadzie. Dla każdego dnia Veloq bierze każdą liczbę z **pierwszego źródła w twojej kolejności, które tę liczbę ma**. HRV może pochodzić z Garmina, podczas gdy waga z intervals.icu tego samego dnia. Waga czyta też zaimportowane pliki aktywności, po tych czterech źródłach.

Domyślnie kolejność to intervals.icu, Garmin, Health Connect, Apple Health. Przy dwóch lub więcej włączonych konektorach na ekranie Konto pojawia się kontrolka **{{label sources.wellnessOrder.title}}**. Przesuń konektor w górę lub w dół albo ustaw **{{label sources.wellnessOrder.useFrom}}** na jeden konektor.

Co może dać każde:

- **Garmin** (potrzebuje twojego klucza Garmina): tętno spoczynkowe, HRV jako średnia z ostatniej nocy, sen, wynik snu, waga, tkanka tłuszczowa, VO2max i kroki. Sam Garmin daje też Body Battery, własny stres, oddychanie i pulsoksymetrię.
- **Health Connect** (Android): tętno spoczynkowe, HRV, sen i waga.
- **Apple Health** (iPhone i iPad): tętno spoczynkowe, HRV, sen, waga i kroki.
- **intervals.icu** to jedyne źródło bolesności, zmęczenia, stresu, nastroju i motywacji.

## Kroki i liczby Garmina

Pod pięcioma miarami karta dodaje wiersz dla każdej z tych, które mają twoje dni: **{{label wellness.steps}}**, **{{label wellness.vo2max}}**, **{{label wellness.bodyFat}}**, **{{label wellness.bodyBattery}}**, **{{label wellness.garminStress}}**, **{{label wellness.respiration}}** i **{{label wellness.pulseOx}}**. Wiersz bez liczby w zakresie jest pomijany. Przeciągnij do dnia, a karta nazwie, skąd pochodzą kroki i VO2max tego dnia, i powie, które liczby są z Garmina.

**{{label wellness.garminStress}}** to to, co zmierzył zegarek. To nie jest wynik stresu, który sam zapisujesz w intervals.icu, i te dwa nigdy nie dzielą wiersza. Te same liczby pojawiają się, gdy wybierzesz dzień w kalendarzu aktywności.

## HRV to nie jedna liczba

Garmin, Apple Health i inne mierzą HRV na różne sposoby. Veloq opisuje każdy („HRV, średnia nocna”, „HRV według SDNN”). Jeśli twoje źródła zmienią metodę w połowie, każdy odczyt nadal jest rysowany, ale linia pęka tam, gdzie metoda się zmienia, a wygładzanie nigdy nie przechodzi przez pęknięcie. Zakres i średnia obok wiersza obejmują metodę dnia, który jest na ekranie.

## Wygładzanie

Dzienne odczyty są szumne. Stuknij chip wygładzania, żeby wybrać **{{label wellness.smoothingNone}}**, okno od 3 do 28 dni albo **{{label wellness.smoothingAuto}}**. Auto nie używa wygładzania dla tygodnia i poszerza się wraz z zakresem. Linia jest wygładzona, ale gdy przeciągniesz do dnia, odczyt jest własny dla tego dnia.

## Strzałki na podsumowaniu

Na karcie podsumowania i w widżecie strzałka porównuje dzisiaj z najbliższym odczytem dzień wcześniej (tydzień dla wagi). Potrzebuje wcześniejszych odczytów, z którymi porówna, i ignoruje zmiany zbyt małe, żeby coś znaczyły: 2 ms HRV, 1 uderzenie na minutę tętna spoczynkowego, 0,3 kg wagi. Waga, zmęczenie i forma nigdy nie czytają się jako lepsze lub gorsze.
