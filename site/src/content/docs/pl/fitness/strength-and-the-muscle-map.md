---
title: "Siła i mapa mięśni"
description: "Co pokazuje karta Siła, jak czytać mapę mięśni, równowagę i progresję oraz jak poprawić serię, którą zegarek pomylił."
sidebar:
  order: 9
translatedFrom: 3b6cde607c75ae6edf3e58c9d57ccf6c6d7136c1
claims:
  - says: Sets come from the file of a strength activity, or from a session recorded in Veloq, and only active sets count.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/strength/mod.rs
  - says: There are fifteen muscle groups.
    proof: modules/veloqrs/rust/veloqrs/src/strength/muscles.rs#MUSCLES
  - says: A set counts one for each primary muscle and half for each secondary muscle.
    proof: modules/veloqrs/rust/veloqrs/src/strength/aggregate.rs
  - says: Balance compares quadriceps with hamstrings, chest with upper back, and biceps with triceps.
    proof: modules/veloqrs/rust/veloqrs/src/strength/aggregate.rs#BALANCE_PAIRS
  - says: A pair with too few weighted sets in total is not judged.
    proof: modules/veloqrs/rust/veloqrs/src/strength/aggregate.rs#MIN_BALANCE_SIGNAL
  - says: Estimated one-rep max is for sets of one to ten repetitions only.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/screens/strength.rs#estimated_one_rep_max
  - says: A set can be reassigned to another exercise, and reverted.
    proof: src/features/strength/hooks/useCorrectExercise.ts
  - says: Equipment holds bars, plates and fixed weights, and is shared and imported as a file.
    proof: src/app/strength-equipment.tsx
---

W **{{label insights.title}}** karta **{{label insights.strength}}** zamienia twoje serie w obraz tego, dokąd idzie praca. Pokazuje się, gdy twoja biblioteka ma sesje siłowe.

{{walk insights-strength}}

Wybierz okres, od tygodnia do sześciu miesięcy. Serie pochodzą z pliku aktywności siłowej (na przykład z zegarka) albo z sesji, którą nagrałeś w Veloq. Liczą się tylko serie robocze. Przerwy, rozgrzewki i wyciszenia nie.

## Mapa mięśni

Ciało, z przodu i z tyłu, cieniowane tym, ile pracy wykonała każda z 15 grup mięśni. Im ciemniejszy odcień, tym więcej. Odcienie są względne wobec twojego najbardziej zapracowanego mięśnia w okresie, więc mapa pokazuje, dokąd poszła praca, nie czy było jej dość.

Stuknij mięsień albo przytrzymaj i przeciągnij po mapie, żeby go odczytać i zobaczyć, które ćwiczenia w niego uderzają.

Mięśnie, które pracują w ćwiczeniu, to własna tabela Veloq według typu ćwiczenia. Przysiad ze sztangą jest na przykład liczony jako ćwiczenie na czworogłowy. To wskazówka, nie badanie. Rysowane ciało idzie za płcią z twojego profilu.

## Serie ważone

Seria liczy się w całości dla głównego mięśnia, który pracuje, i w połowie dla każdego pomocnika. Wyciskanie leżąc to seria klatki piersiowej i pół serii dla tricepsów i barków. Powtórzenia i objętość są dzielone na pół tak samo, więc jedno ćwiczenie nigdy nie liczy się dwa razy.

## Równowaga

**{{label insights.strengthBalance.volumeSplit}}** zestawia jedną stronę pary z drugą: czworogłowy z dwugłowymi, klatkę z górną częścią pleców, bicepsy z tricepsami. Mówi, jak nierówna jest objętość: blisko, warta obserwacji, daleko od normy albo **{{label insights.strengthBalance.oneSided}}**. Nigdy nie nazywa jednej strony lepszą. Jeśli para ma ledwie kilka serii po obu stronach, jest pomijana, zamiast oceniana na szumie.

## Progresja

Jaki okres byś nie wybrał, progresja patrzy na ostatnie cztery tygodnie. Zestawia średnią z dwóch najnowszych tygodni z dwoma poprzednimi. Zmiana o 15 procent lub więcej pokazuje się jako w górę lub w dół.

## Jedno ćwiczenie

Stuknij ćwiczenie, żeby zobaczyć swoją najlepszą serię, szacowany jednopowtórzeniowy maksymalny ciężar, najlepszą objętość, ten maksymalny ciężar w czasie i każdą sesję. Maksimum jednego powtórzenia to szacunek z serii od jednego do dziesięciu powtórzeń, więc seria dwudziestu go nie zasila.

## Gdy zegarek się pomylił

Otwórz aktywność, potem **{{label activityDetail.tabs.exercises}}**. Zaznacz serie, które zostały błędnie nazwane, stuknij **{{label strength.changeExercise}}** i wybierz właściwe. **{{label strength.revertCorrection}}** przywraca poprzednie.

W treningu siłowym nagranym w Veloq z zegarkiem działającym obok seria, której powtórzenia albo ciężar różnią się od pliku zegarka, pokazuje pod sobą liczby zegarka. Stuknij je, żeby je przyjąć. Dopóki tego nie zrobisz, seria trzyma to, co zapisałeś.

## Sprzęt

Jeśli nagrywasz sesje siłowe w Veloq, **{{label strength.equipment.title}}** (w Nagrywaniu, potem w ustawieniach siły) przyjmuje twoje gryfy, talerze i stałe ciężary. Podczas nagrywania Veloq mówi ci wtedy, co nałożyć na każdą stronę gryfu.

## Szczegóły

[Liczby siłowe](../advanced/strength-figures/) mają rachunki, a karty w Analizach są w [Karta Analizy](../insights/).
