---
title: "Czytanie kondycji, zmęczenia i formy"
description: "Co znaczą trzy linie na wykresie Kondycji, jak czytać strefy formy i co dodają kalendarz i karta tygodnia."
sidebar:
  order: 4
translatedFrom: 9947ec04f6eb243dad02803acbd0443e3a782851
claims:
  - says: Fitness, fatigue and form are the days intervals.icu served, and Veloq adds nothing to them.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/wellness.rs#wellness_days
  - says: A library without intervals.icu holds no fitness, fatigue or form, and an earlier version's are cleared.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/fitness/fitness_series.rs#clear_worked_out_figures
  - says: The days default to 42 for fitness and 7 for fatigue.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/screens/zones.rs#DEFAULT_FITNESS_DAYS
  - says: Form is rounded fitness minus rounded fatigue, and the same four edges place absolute and percentage form in a zone.
    proof: modules/veloqrs/rust/veloqrs/src/form.rs#FORM_ZONE_BOUNDS
  - says: The Form setting follows the intervals.icu profile on Auto, and reads absolute when the library has no profile.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/wellness.rs#reads_form_as_percent
  - says: A day picked on the grid under the period opens its activity, or a picker when it holds several.
    proof: src/app/sheets/day-activities.tsx
---

Wykres {{label fitnessScreen.fitnessAndFatigue}} to pierwsza rzecz na stronie {{label fitnessScreen.places.fitness}} i ta, po którą większość ludzi otwiera Veloq.

{{walk tab-fitness}}

## Trzy liczby

- **Kondycja** to twoje obciążenie treningowe uśrednione na długim odcinku, {{fact fitness.defaultDays.fitness}} dni, chyba że intervals.icu mówi inaczej. Rośnie powoli i powoli spada. To, co zbudowałeś.
- **Zmęczenie** to to samo obciążenie uśrednione na krótkim odcinku, {{fact fitness.defaultDays.fatigue}} dni. Skacze po ciężkim tygodniu i spada po odpoczynku. To, co niesiesz.
- **Forma** to kondycja minus zmęczenie. Dodatnia znaczy, że niesiesz mniej, niż zbudowałeś. Ujemna znaczy, że z tego czerpiesz.

Wszystkie trzy są z intervals.icu, liczone tam z obciążeń, które ma. Veloq pokazuje je takimi, jakie są, i niczego nie dodaje, więc aktywność, której intervals.icu nie ma, żadnej z nich nie rusza. Biblioteka bez intervals.icu nie ma wykresu kondycji.

## Strefy

Wykres formy pod liniami jest cieniowany w strefach:

- **{{label formZones.highRisk}}**, bardzo ujemna: dużo zmęczenia jak na kondycję, która za nim stoi.
- **{{label formZones.optimal}}**: zakres, w którym zwykle robi się ciężki trening.
- **{{label formZones.greyZone}}**, w okolicy zera: ani zmęczony, ani świeży.
- **{{label formZones.fresh}}**: wypoczęty, gotowy do startu.
- **{{label formZones.transition}}**: tak wypoczęty, że prawdopodobnie straciłeś kondycję.

Dokładne granice i rachunki są w [kondycja, zmęczenie i forma](../advanced/fitness-fatigue-and-form/). To wskazówki, nie reguły. Wielu ludzi czuje się dobrze na brzegu strefy, a źle w jej środku.

**{{label settings.formDisplay}}** w ustawieniach {{label settings.display}} wybiera, czy forma czyta się jako liczba, czy jako procent kondycji. **{{label settings.formDisplayAuto}}** idzie za twoim profilem w intervals.icu, a jeśli go nie masz, czyta się jako liczba.

## Czytanie dnia

Przeciągnij po wykresie, żeby odczytać dowolny dzień. Mała siatka pod okresem to twój ostatni rok, jeden kwadrat na dzień, a podbarwione kwadraty to wybrany okres. Naciśnij albo przeciągnij po niej, a data dnia, aktywności i czas ruchu zajmą miejsce okresu. Stuknij tę linię, a dzień się otworzy. Jeśli tego dnia zrobiłeś więcej niż jedno, wybierasz które. Krzyżyk przywraca okres.

**{{label fitnessScreen.rampRate}}** to jak bardzo zmieniła się twoja kondycja w ostatnim tygodniu, według intervals.icu. Stromy wzrost to sposób, w jaki ludzie się kontuzjują, więc obserwuj go po serii ciężkich tygodni.

Stuknij **{{label fitnessScreen.understandingMetrics}}**, żeby zobaczyć obowiązujące dni i skąd pochodzą liczby. [Czyja to liczba](../whose-number-it-is/) wyjaśnia, dlaczego to ma znaczenie.

## Strona kalendarza

**{{label fitnessScreen.places.calendar}}** daje inny widok tych samych tygodni:

- **Karta tygodnia** porównuje ten tydzień, miesiąc lub dłuższy okres z takim samym odcinkiem przed nim: aktywności, czas, dystans i obciążenie. Nie pokazuje strzałki, chyba że oba odcinki są w pełni na twoim telefonie.
- **Kalendarz aktywności** to do roku dni, pokolorowanych sumą czasu ruchu. Dotknij i przeciągnij, żeby odczytać kondycję, zmęczenie, formę, sen i wagę z dnia.
- **Porównanie lat** zestawia ten rok z zeszłym, miesiąc po miesiącu.

Jeśli komunikat mówi, że część zakresu nie jest jeszcze pobrana, stuknij go, a arkusz historii pozwoli ci pobrać resztę.
