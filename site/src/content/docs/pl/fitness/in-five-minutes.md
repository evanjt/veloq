---
title: "Kondycja w pięć minut"
description: "Karta Kondycja, jej cztery strony i jedna idea, która wyjaśnia, czyją liczbę oglądasz."
sidebar:
  order: 2
translatedFrom: aacfcb1cb6d99daf5515c51a1d3348852b293a88
claims:
  - says: The Fitness tab has four pages, Fitness, Calendar, Performance and Trends.
    proof: src/features/fitness/screens/FitnessScreen.tsx
  - says: One range picker serves the Fitness, Performance and Trends pages, and Performance picks one sport of cycling, running and swimming from a row of icons.
    proof: src/features/fitness/components/FitnessSportRow.tsx
  - says: Trends offers an icon for every sport family the library holds, any number of them chosen, none chosen meaning every sport.
    proof: src/features/fitness/components/TrendsSportRow.tsx
  - says: Choosing cycling, running or swimming on Trends puts Performance on that sport's curve, and choosing a sport with no curve leaves Performance as it was.
    proof: src/features/fitness/screens/FitnessScreen.tsx
  - says: On the Fitness page the range picker sits over a strip of the year's days, and pressing or dragging on it selects a day that the fitness and wellness charts read until it is cleared.
    proof: src/features/stats/components/PeriodDayBar.tsx
  - says: Trends opens on a Volume card, a bar a day for a week or a month and a bar a week beyond, stacked by sport, whose average leaves out the bar still running.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/fitness/derivations/pooled/totals.rs#volume_spans
  - says: Hours, distance or load is one choice for the Trends page, shared by the Volume card and the year comparison.
    proof: src/features/fitness/screens/FitnessScreen.tsx
  - says: The cards on a page can be hidden or reordered from the screen's edit sheet.
    proof: src/features/fitness/lib/fitnessLayout.ts
  - says: With no intervals.icu and no wellness source, the Fitness tab opens on Calendar.
    proof: src/shared/app/fitnessEntry.ts
  - says: Load, fitness, fatigue and form are intervals.icu's, and a library without intervals.icu has none.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/fitness/fitness_series.rs#clear_worked_out_figures
  - says: The Calendar page holds the Week plan card, eight rows a week, Monday to Sunday then Any day, with arrows to step the week and an Open plan row that opens the Plan screen on that week.
    proof: src/features/fitness/components/sections/WeekPlanCard.tsx
  - says: The week plan is kept on the phone and in its backup, and works with no intervals.icu account.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/week_plan/plan_read.rs#build_weeks
---

Karta **{{label navigation.fitness}}** to miejsce, w którym mieszkają liczby o *tobie*, w odróżnieniu od liczb o jednej aktywności. Jak bardzo jesteś sprawny, jak zmęczony, jak układają się twoje najlepsze wysiłki i jakie są twoje progi.

{{walk tab-fitness}}

## Cztery strony

Przesuń palcem w bok albo stuknij nazwę u góry.

- **{{label fitnessScreen.places.fitness}}** zawiera wykres {{label fitnessScreen.fitnessAndFatigue}} i twoje trendy samopoczucia. [Kondycja, zmęczenie i forma](../fitness-fatigue-and-form/) mówi, jak go czytać.
- **{{label fitnessScreen.places.calendar}}** to twój własny plan na tydzień, karta tygodnia i rok dni pokolorowanych według tego, jak długo się ruszałeś. [Ekran Plan](../the-plan-screen/) omawia plan.
- **{{label fitnessScreen.places.performance}}** to twoja krzywa mocy albo tempa. Omawiają ją [Krzywe i najlepsze wysiłki](../curves-and-best-efforts/).
- **{{label fitnessScreen.places.trends}}** to to, co robiłeś: twoje {{label fitnessScreen.volume}} w zakresie, strefy treningowe i ten rok na tle zeszłego.

Bez intervals.icu i bez źródła samopoczucia nie ma kondycji do pokazania, więc karta otwiera się na **{{label fitnessScreen.places.calendar}}**, która ma twoje własne sumy.

Jeden wybór zakresu (od tygodnia do roku) ustawia przedział dla Kondycji, Wydajności i Trendów razem. Na stronie Kondycja wybór siedzi nad paskiem dni roku, po jednym bloku na każdy, cieniowanym według tego, jak długo się ruszałeś, z wybranym zakresem podbarwionym za nimi. Naciśnij albo przeciągnij po pasku, żeby wybrać dzień: wykresy kondycji i samopoczucia czytają ten dzień, a **{{label fitnessScreen.clearDay}}** przywraca je. Strona Kalendarz ma przypięty ten sam wybór zakresu i ten sam pasek, więc dzień wybrany na jednej z tych stron jest dniem, który pokazują obie. Jej karta tygodnia ma własny wybór tygodnia, miesiąca i dłuższego okresu. Wydajność ma rząd trzech ikon sportów (kolarstwo, bieganie, pływanie) i nazywa ten, który wybierzesz. Dopóki nie wybierzesz jednego, Veloq bierze ten z trzech, który robiłeś ostatnio najczęściej, albo możesz ustawić **{{label settings.primarySport}}** w Ustawieniach. Trendy mają ikonę dla każdego rodzaju sportu, który uprawiałeś. Stukaj, ile chcesz, albo wcale, żeby policzyć wszystko. Wybranie tam kolarstwa, biegania albo pływania przenosi Wydajność na tę samą krzywą. Sport bez krzywej, jak trening na siłowni, zostawia Wydajność tam, gdzie była.

Karta **{{label fitnessScreen.volume}}** rysuje słupek na dzień dla tygodnia albo miesiąca i słupek na tydzień, od poniedziałku do niedzieli, dla czegokolwiek dłuższego. Każdy słupek jest ułożony według sportu w kolorze tego sportu, więc tydzień z jazdą i bieganiem pokazuje oba. Wybierz sport w rzędzie nad nim, a zostają tylko jego słupki, ze skalą narysowaną na nowo. Dwie liczby nad słupkami to średnia na dzień albo tydzień i suma zakresu. Średnia liczy tylko słupki, które się skończyły, więc ten, który jeszcze trwa, jest narysowany konturem i pominięty. Stuknij albo przeciągnij po słupku, żeby jego daty i wartości trafiły w te same dwa miejsca. **{{label stats.hours}}**, **{{label activity.distance}}** albo **{{label metrics.load}}** to jeden wybór dla strony, a porównanie lat za nim idzie. Siła nie ma dystansu, więc ta para dostaje pusty wykres, który o tym mówi.

## Twój plan tygodnia

Strona **{{label fitnessScreen.places.calendar}}** zawiera kartę **{{label weekPlan.title}}**, pod kartą tygodnia, dopóki ich nie przestawisz. To plan, który piszesz na tydzień, w ośmiu rzędach: od poniedziałku do niedzieli, potem **{{label weekPlan.anyDay}}**. Każdy rząd ma wysokość jednej linii, pusty czy pełny, więc karta nigdy nie zmienia wysokości, gdy napływają dane. Zawiera plan i nic więcej. To, co zrobiłeś, jest na karcie tygodnia pod nią i na stronie Kondycja. Planowanie na przód, wracanie do przeszłości i przypisywanie tego, co zrobiłeś, są na stronie [planowania treningu](../planning/).

{{walk fitness-calendar}}

- Stuknij rząd z wpisem, żeby otworzyć jego dzień.
- Stuknij pusty rząd, żeby dodać wpis do tego dnia.
- Strzałkami u góry przejdziesz do innego tygodnia.
- **{{label plan.open}}**, na dole, otwiera [ekran Plan](../the-plan-screen/) na tygodniu, który pokazuje karta, z tym, co zaplanowałeś, obok tego, co zrobiłeś.

Plan jest trzymany na twoim telefonie i w jego kopii zapasowej. Działa bez konta intervals.icu, a biblioteka Veloq z samymi plikami, Garminem albo źródłem zdrowia ma go tak samo.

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

Gdy chcesz poznać metodę za liczbą, [strony zaawansowane](../#the-detail) podają rachunki.
