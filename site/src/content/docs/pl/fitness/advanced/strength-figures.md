---
title: "Liczby siłowe"
description: "Jak liczone są serie ważone, schemat ciała, równowaga, progresja i szacowane maksimum jednego powtórzenia."
sidebar:
  order: 6
translatedFrom: 3c5fd0b9a658dd4550d9bdad8a9675abc6bcd713
claims:
  - says: Sets come from the file of a strength activity, or from a session recorded in Veloq, and only active sets count.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/strength/mod.rs
  - says: There are fifteen muscle groups.
    proof: modules/veloqrs/rust/veloqrs/src/strength/muscles.rs#MUSCLES
  - says: A set counts one for each primary muscle and half for each secondary muscle.
    proof: modules/veloqrs/rust/veloqrs/src/strength/aggregate.rs
  - says: A set's volume is its weight times its repetitions, and a set with no repetitions has none.
    proof: modules/veloqrs/rust/veloqrs/src/strength/volume.rs#set_volume_kg
  - says: The diagram has five shades, and each shade's ceiling is a round step.
    proof: modules/veloqrs/rust/veloqrs/src/strength/aggregate.rs#diagram_shade_ceilings
  - says: Progression sets the average of the last two weeks against the average of the first two, and moves at a share of change.
    proof: modules/veloqrs/rust/veloqrs/src/strength/aggregate.rs#progressions_for
  - says: Balance compares quadriceps with hamstrings, chest with upper back, and biceps with triceps, larger side over smaller.
    proof: modules/veloqrs/rust/veloqrs/src/strength/aggregate.rs#BALANCE_PAIRS
  - says: A pair with too few weighted sets in total is not judged, and the total of both sides is what counts.
    proof: modules/veloqrs/rust/veloqrs/src/strength/aggregate.rs#MIN_BALANCE_SIGNAL
  - says: A balance is called out at one ratio and imbalanced at a larger one.
    proof: modules/veloqrs/rust/veloqrs/src/strength/aggregate.rs#WATCH_RATIO
  - says: Estimated one-rep max is weight times one plus repetitions over thirty, for sets of one to ten repetitions only.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/screens/strength.rs#estimated_one_rep_max
  - says: A set can be reassigned to another exercise, and reverted.
    proof: src/features/strength/hooks/useCorrectExercise.ts
---

Karta Siła we Wnioskach liczy serie. Ta strona mówi, ile warta jest seria i jak z nich zbudowana jest każda liczba na karcie.

Siła to karta we Wnioskach, **{{label insights.strength}}**. Pojawia się, gdy biblioteka ma serie siłowe albo wie o aktywnościach siłowych, których pliki dopiero nadejdą.

{{walk insights-strength}}

## Skąd biorą się serie

Plik aktywności siłowej wylicza jej serie. Sesja nagrana w Veloq też. Liczą się tylko serie robocze: przerwy, rozgrzewki i wychłodzenia nie.

## Serie ważone

Seria jest zaliczana każdemu mięśniowi, który jej ćwiczenie pracuje. Mięsień, który ćwiczenie pracuje najpierw, liczy się za jeden, a ten, który pracuje jako drugi, za pół. Ta suma to **serie ważone** mięśnia i to jednostka, w której mówi większość karty.

**Objętość** serii to jej ciężar razy powtórzenia. Seria bez powtórzeń, taka jak utrzymanie pozycji albo noszenie, nie ma objętości.

## Schemat ciała

Schemat cieniuje {{fact strength.diagramShades}} poziomów na 15 grupach mięśni, z przodu i z tyłu. Szczyt każdego odcienia to okrągła liczba (1, 2, 2,5 albo 5 razy potęga dziesięciu), dobrana tak, żeby najbardziej obciążony mięsień wypadł w najwyższym odcieniu. Stuknij mięsień albo przytrzymaj i przeciągnij po schemacie, żeby go odczytać.

Które mięśnie pracują w ćwiczeniu, to własna tabela Veloq, według kategorii ćwiczenia, z wpisem dla każdego nazwanego ćwiczenia, które różni się od swojej kategorii.

## Równowaga

**{{label insights.strengthBalance.volumeSplit}}** porównuje serie ważone w trzech parach przeciwstawnych mięśni: czworogłowe i dwugłowe uda, klatka piersiowa i górna część pleców, biceps i triceps. Dla każdej pary większa strona jest dzielona przez mniejszą:

| Stosunek                                                             | Czyta się jako                              |
| -------------------------------------------------------------------- | ------------------------------------------- |
| Poniżej {{fact strength.watchRatio}}                                 | Wyważone                                    |
| {{fact strength.watchRatio}} do {{fact strength.imbalancedRatio}}    | Warte obserwowania                          |
| {{fact strength.imbalancedRatio}} albo więcej                        | Niewyważone                                 |
| Jedna strona nie ma nic                                              | {{label insights.strengthBalance.oneSided}} |

Para z mniej niż {{fact strength.minBalanceSets}} serii ważonych po obu stronach razem jest pomijana, jaki by nie był jej stosunek: dwie serie przy jednej to ten sam stosunek co dwadzieścia przy dziesięciu, a mówi znacznie mniej. Żadna strona nie jest nazywana lepszą.

## Progresja

Progresja porównuje średnie serie ważone z ostatnich dwóch tygodni z pierwszymi dwoma tygodniami z tygodni, które bierze pod uwagę. Zmiana o {{fact insights.volumeChangePercent}} procent albo więcej jest nazwana wzrostem lub spadkiem, a każda mniejsza stałą. Mięsień, który w pierwszych dwóch tygodniach nie miał nic, a od tamtej pory coś ma, czyta się jako wzrost.

## Szacowane maksimum jednego powtórzenia

Dla serii od jednego do dziesięciu powtórzeń oszacowanie to ciężar × (1 + powtórzenia ÷ 30). Seria spoza tego zakresu go nie daje. Stuknij ćwiczenie, żeby zobaczyć jego najlepszą serię, najlepszą objętość, szacowane maksimum jednego powtórzenia w czasie i każdą sesję.

## Poprawianie ćwiczenia

Zegarek może źle nazwać serię. W ćwiczeniach aktywności możesz zaznaczyć serie, wybrać, czym były, a **{{label strength.revertCorrection}}** przywraca je z powrotem. Karta liczy potem poprawione serie.
