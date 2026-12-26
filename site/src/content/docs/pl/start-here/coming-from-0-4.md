---
title: "Przejście z 0.4"
description: "Co się zmienia po aktualizacji z 0.4, co działa jak dawniej i gdzie opisano każdą zmianę."
sidebar:
  order: 5
translatedFrom: 894dec1863f8e9c536f023bb52b8a2d57f840e43
claims:
  - says: Removing a source keeps the data it brought into the library.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/library/sources.rs
  - says: Form reads as absolute, as a percent of fitness, or on Auto, which follows the intervals.icu profile.
    proof: src/app/display-settings.tsx
---

Aktualizacja zachowuje twoją bibliotekę na telefonie. intervals.icu działa jak dawniej. Poniższe zmiany warto znać.

## Co nowego

- **Więcej źródeł.** Garmin, Apple Health albo Health Connect i twoje własne pliki mogą stać obok intervals.icu. [Źródła](../../sources/) mówią, jak każde z nich napełnia bibliotekę. Usunięcie jednego zachowuje to, co przyniosło.
- **Które źródło idzie pierwsze.** Kolejność samopoczucia decyduje, której liczby użyć, gdy dwa źródła podają tę samą. [Która liczba wygrywa](../../sources/advanced/which-figure-wins/) wyjaśnia regułę.
- **Forma jako udział kondycji.** Ustaw **{{label settings.formDisplay}}** na procent w **{{label settings.display}}** albo zostaw Auto, żeby iść za intervals.icu. [Kondycja, zmęczenie i forma](../../fitness/fitness-fatigue-and-form/) wyjaśnia liczby.
- **Kopie zapasowe czekają na klucz odzyskiwania.** Zapisz go raz, a codzienne kopie idą dalej. [Klucz odzyskiwania](../../backup-and-privacy/recovery-key/) pokazuje jak.

{{walk settings-display}}

## Co się zmieniło

- Wysokość pochodzi tylko z tego, co zapisało urządzenie. Profile, nachylenia i najlepsze podjazdy mogą się czytać inaczej.
- Liczby przejazdów są liczone na nowo przy pierwszym otwarciu, a odcinki mogą się przesunąć przy następnym uruchomieniu wykrywania.
- Niektóre liczby są wyliczane inaczej: tempo progowe, średnia prędkość, najwyższa strefa mocy i okresy kroczące.

## Co odeszło

- Eksport GPX albo GeoJSON każdej aktywności.
- Szukanie dopasowań na aktywności.
