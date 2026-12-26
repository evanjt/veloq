---
title: "Kondycja w pięć minut"
description: "Karta Kondycja, jej cztery strony i jedna idea, która wyjaśnia, czyją liczbę oglądasz."
sidebar:
  order: 2
translatedFrom: 3c57dc3e4abf3463f82c616ca3eff6ca147ce3ed
claims:
  - says: The Fitness tab has four pages, Fitness, Calendar, Performance and Trends.
    proof: src/features/fitness/screens/FitnessScreen.tsx
  - says: One range picker serves the Fitness, Performance and Trends pages, and the sport chips sit on Performance and Trends.
    proof: src/features/fitness/components/FitnessSportRow.tsx
  - says: On the Fitness page the range picker sits over a strip of the year's days, and pressing or dragging on it selects a day that the fitness and wellness charts read until it is cleared.
    proof: src/features/stats/components/PeriodDayBar.tsx
  - says: The cards on a page can be hidden or reordered from the screen's edit sheet.
    proof: src/features/fitness/lib/fitnessLayout.ts
  - says: Load, fitness, fatigue and form are intervals.icu's, and a library without intervals.icu has none.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/fitness/fitness_series.rs#clear_worked_out_figures
---

Karta **{{label navigation.fitness}}** to miejsce, w którym mieszkają liczby o *tobie*, w odróżnieniu od liczb o jednej aktywności. Jak bardzo jesteś sprawny, jak zmęczony, jak układają się twoje najlepsze wysiłki i jakie są twoje progi.

{{walk tab-fitness}}

## Cztery strony

Przesuń palcem w bok albo stuknij nazwę u góry.

- **{{label fitnessScreen.places.fitness}}** zawiera wykres {{label fitnessScreen.fitnessAndFatigue}} i twoje trendy samopoczucia. [Kondycja, zmęczenie i forma](../fitness-fatigue-and-form/) mówi, jak go czytać.
- **{{label fitnessScreen.places.calendar}}** to karta tygodnia, rok dni pokolorowanych według tego, jak długo się ruszałeś, i ten rok na tle zeszłego.
- **{{label fitnessScreen.places.performance}}** to twoja krzywa mocy albo tempa. Omawiają ją [Krzywe i najlepsze wysiłki](../curves-and-best-efforts/).
- **{{label fitnessScreen.places.trends}}** to strefy treningowe, szacowane FTP, próg i rozprzężenie tlenowe.

Jeden wybór zakresu (od tygodnia do roku) ustawia przedział dla Kondycji, Wydajności i Trendów razem. Na stronie Kondycja wybór siedzi nad paskiem dni roku, po jednym bloku na każdy, cieniowanym według tego, jak długo się ruszałeś, z wybranym zakresem podbarwionym za nimi. Naciśnij albo przeciągnij po pasku, żeby wybrać dzień: wykresy kondycji i samopoczucia czytają ten dzień, a **{{label fitnessScreen.clearDay}}** przywraca je. Strona Kalendarz go nie ma, a jej karta tygodnia ma własny wybór tygodnia, miesiąca i dłuższego okresu. Chipy sportów (kolarstwo, bieganie, pływanie) pojawiają się na Wydajności i Trendach. Dopóki nie wybierzesz jednego, Veloq bierze ten z trzech, który robiłeś ostatnio najczęściej, albo możesz ustawić **{{label settings.primarySport}}** w Ustawieniach.

Pociągnij w dół, żeby poprosić o synchronizację.

## Jedna idea: czyja to liczba

Obciążenie, kondycja, zmęczenie i forma są z intervals.icu. Veloq pokazuje je tak, jak podaje intervals.icu, i żadnej z nich sam nie liczy:

- **Tylko intervals.icu.** Każda liczba jest z intervals.icu.
- **intervals.icu plus inne źródła** (pliki, Garmin, własne nagrania telefonu). Kondycja, zmęczenie i forma to dni z intervals.icu. Aktywność, której intervals.icu nie ma, nie ma obciążenia i nic do nich nie dodaje.
- **Bez intervals.icu.** Nie ma obciążenia, kondycji, zmęczenia ani formy. Sumy, kalendarz, krzywe, najlepsze wysiłki i samopoczucie nadal są.

[Czyja to liczba](../whose-number-it-is/) podaje szczegóły i krótką listę rzeczy, których bez intervals.icu nie dostajesz.

## Dwie rzeczy warte zrobienia najpierw

1. Otwórz przycisk **{{label fitnessScreen.understandingMetrics}}** na wykresie. Mówi, czym są liczby i skąd pochodzą.
2. Sprawdź swoje progi. Pochodzą z twoich źródeł, a twoje strefy i czas spędzony w każdej idą za nimi. [Progi i profil](../thresholds-and-profile/) mówi, skąd pochodzi każdy.

## Szczegóły

Gdy chcesz poznać metodę za liczbą, [strony zaawansowane](../) podają rachunki.
