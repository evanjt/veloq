---
title: "Laboratorium wykrywania"
description: "Jak komputer wypróbowuje ustawienia odcinków i grupowania tras na jednym obszarze jazdy, zanim którekolwiek zostanie zachowane."
sidebar:
  order: 2
translatedFrom: cc5f4882069cb01673fab747db34195b7ff04537
claims:
  - says: The lab offers the section settings or the route grouping, and the address holds the mode, the riding area and each value under trial.
    proof: web/connect/detectionLab.ts#labMode
  - says: The phone is asked for the riding areas, ranked by visits, and the first is chosen unless the address names another.
    proof: web/connect/detectionLab.ts#labArea
  - says: The lab is offered only when the phone lists every method it asks.
    proof: web/connect/detectionLab.ts#labListed
  - says: A section run is one slot on the phone, shared with its own preview screen, so a release while a run is in flight cancels it and starts another, and an answer about a superseded run changes nothing.
    proof: web/connect/detectionLab.ts
  - says: A value the engine would refuse is the held one.
    proof: web/connect/detectionLab.ts#trialOf
  - says: The before and after lists and the pairing of their sections come from the engine, and the page compares nothing.
    proof: web/connect/detectionLab.ts
  - says: Leaving the lab with values tried drops them, and keeping them asks first, because it analyses the whole library again.
    proof: web/connect/pages/DetectionLab.tsx
  - says: Detection is held while the phone finishes other work, and the lab says so and lifts by itself.
    proof: web/connect/pages/DetectionLab.tsx
---

Laboratorium to miejsce, w którym zobaczysz, co zrobiłoby ustawienie wykrywania, zanim to zrobi. Zmiana ustawienia na serio oznacza, że telefon analizuje całą bibliotekę od nowa. Laboratorium uruchamia to samo wykrywanie na jednym obszarze jazdy i rysuje wynik obok tego, co masz teraz.

{{walk connect-detection-lab}}

## Co pokazuje

**{{label connectPage.detectionLab.mode}}** wybiera, co jest wypróbowywane: ustawienia odcinków albo **{{label connectPage.detectionLab.modeGrouping}}**. **{{label connectPage.detectionLab.area}}** wylicza miejsca, w których jeździsz najczęściej, każde z nazwą i liczbą odwiedzin, a pierwsze jest wybrane, dopóki nie wskażesz innego. **{{label connectPage.detectionLab.values}}** to suwaki w zakresach, na których uruchomiono silnik, zaczynające od wartości, które telefon ma teraz.

W trybie odcinków mapa rysuje odcinki, które telefon ma teraz, i to, co zmieniłyby nowe wartości. Legenda nazywa trzy rzeczy, które odczytasz z kolorów: **{{label connectPage.detectionLab.legendRidden}}**, **{{label connectPage.detectionLab.legendMerged}}** i **{{label connectPage.detectionLab.legendDropped}}**. **{{label connectPage.detectionLab.changes}}** wylicza każdy odcinek i to, co się w nim zmienia, albo mówi **{{label connectPage.detectionLab.noChanges}}**

W trybie grupowania strona liczy trasy: **{{label connectPage.detectionLab.groupingNowThen}}**.

## Jak biegnie próba

Puszczenie suwaka uruchamia przebieg na telefonie, a strona pokazuje jego postęp. Telefon ma jedno miejsce na przebieg odcinków i korzysta z niego także jego własny ekran podglądu. Dlatego puszczenie suwaka w trakcie przebiegu anuluje ten przebieg i zaczyna następny, a odpowiedź, która przyjdzie dla wcześniejszego, jest porzucana, więc mapa nigdy nie rysuje mieszanki dwóch.

Jeśli telefon uruchamia własny podgląd, laboratorium mówi **{{label connectPage.detectionLab.busy}}** Jeśli wstrzymuje wykrywanie, aż skończy inną pracę, mówi **{{label connectPage.detectionLab.held}}**, a podgląd, który się nie skończył, podaje czas, o którym może ruszyć ponownie.

Laboratorium samo niczego nie porównuje. Silnik buduje listę przed i listę po i mówi, który odcinek odpowiada któremu, więc laboratorium i podgląd na telefonie się zgadzają.

Wpisana przez ciebie wartość, którą silnik by odrzucił, nie jest próbowana. Laboratorium zostaje przy tej, którą ma telefon.

## Zachowanie albo wyjście

**{{label settings.previewKeep}}** stosuje wartości na telefonie, po potwierdzeniu, które mówi, ile to kosztuje: **{{label settings.previewKeepWarning}}** Dla grupowania mówi **{{label settings.groupingKeepWarning}}** **{{label settings.previewDiscard}}** je porzuca. Wyjście ze strony z wypróbowanymi wartościami najpierw pyta, a wartości nie są zachowywane.

Co wartości znaczą i co każda robi z odcinkami, jest w [Strojeniu](../../../routes-and-sections/advanced/tuning/). Ta sama próba działa na telefonie w Ustawieniach, w podglądzie odcinków.
