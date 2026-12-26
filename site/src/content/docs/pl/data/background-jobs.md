---
title: "Zadania w tle"
description: "Co wylicza ekran zadań w tle, co pokazuje strona zadania i co szczegóły przebiegu mówią o tym, jak się skończył."
sidebar:
  order: 1
translatedFrom: dc9db6eaacff1ee7b9c7cf989509b19177401b9b
claims:
  - says: The screen opens with a headline saying whether anything needs you and how many jobs run and wait, then lists what needs you, what runs, what waits and the recent runs that changed something.
    proof: src/features/settings/components/BackgroundJobsActivityBar.tsx#BackgroundJobsList
  - says: All jobs starts folded and lists every other job in groups, each with its last run or that it is not needed yet.
    proof: src/features/settings/components/BackgroundJobsActivityBar.tsx#BackgroundJobsList
  - says: A job's page shows its progress, what limits it, its errors grouped by reason and its last runs, and opens from the job's row.
    proof: src/features/settings/components/BackgroundJobPage.tsx#BackgroundJobPage
  - says: The limits section shows the share of the day's requests used, a hold, and the job it waits behind.
    proof: src/features/settings/components/BackgroundJobPage.tsx#Limits
  - says: Each error reason on a job's page opens the activities that failed for it.
    proof: src/features/settings/components/BackgroundJobPage.tsx#BackgroundJobErrors
  - says: Each run in the last runs opens a detail page for that run.
    proof: src/features/settings/components/BackgroundJobPage.tsx#RunRow
  - says: A run's detail shows why it ended, when it started and finished, how long it took, the counts of what it did in the job's own units, and its errors.
    proof: src/features/settings/components/JobRunDetail.tsx
  - says: A run ends because it finished, the day's share was used up, the server asked it to wait, the connection was lost, it was stopped, the app closed, some items were out of reach, or it failed with a reason.
    proof: src/features/settings/lib/runEnd.ts
  - says: A run's detail says how many items it left for a later run, or that it left none.
    proof: src/features/settings/lib/runEnd.ts#runLeftLine
  - says: A run recorded before the end was kept says the end was not recorded.
    proof: src/features/settings/lib/runEnd.ts#runEndLine
---

Rzadko musisz cokolwiek robić. Veloq wykonuje część pracy bez proszenia: pobiera nowe aktywności, ściąga brakujące im odczyty, znajduje twoje odcinki i zapisuje kopie zapasowe. Ekran zadań w tle mówi, czy cokolwiek z tego potrzebuje ciebie, potem co działa, a co czeka.

## Otwieranie ekranu

Znak zadań w tle siedzi w pasku tytułu Głównej, Kondycji, Analiz, Mapy i Ustawień. Naciśnij go, a pasek, który z niego wyrasta, otworzy ekran.

## Nagłówek

Ekran otwiera się jedną linią. **{{label backgroundJobs.headlineNothing}}** znaczy, że żadne zadanie nie czeka na ciebie. W przeciwnym razie czyta się na przykład „1 zadanie cię potrzebuje”. Pod nią druga linia zlicza, co działa, a co czeka, na przykład „2 działają, 3 czekają”.

{{walk background-jobs}}

## Czego każdy blok od ciebie chce

- **{{label backgroundJobs.needsYou}}**: zadanie, które zatrzymało się wcześniej, albo takie wstrzymane przez odrzucony klucz Garmina. Otwórz je i użyj kontrolki, którą oferuje. Nic innego na ekranie nie prosi cię o działanie.
- **{{label backgroundJobs.runningNow}}**: zadania, które teraz pracują, z paskiem i licznikiem. Nie potrzebują niczego od ciebie.
- **{{label backgroundJobs.waitingBlock}}**: zadania z zaległą pracą, które ruszają same, gdy zeruje się dzienny udział żądań, gdy znów jesteś online albo gdy inne zadanie się skończy. Każdy wiersz mówi, na co czeka.
- **{{label backgroundJobs.recent}}**: trzy ostatnie przebiegi, które coś dodały, zmieniły albo usunęły. Naciśnięcie jednego otwiera ten przebieg.

Zadanie pojawia się tylko w jednym bloku. Zadanie, które wstrzymałeś, czyta się **{{label backgroundJobs.row.paused}}** i siedzi pod Wszystkimi zadaniami, dopóki go nie wznowisz.

## Wszystkie zadania

**{{label backgroundJobs.allJobs}}** zaczyna zwinięte. Otwórz je, żeby zobaczyć każde inne zadanie, w grupach **{{label backgroundJobs.group.syncAndDownloads}}**, **{{label backgroundJobs.group.sectionsAndRoutes}}**, **{{label backgroundJobs.group.libraryUpkeep}}**, **{{label backgroundJobs.group.maps}}** i **{{label backgroundJobs.group.backupsAndExports}}**. Każdy wiersz mówi, kiedy zadanie ostatnio działało, albo „{{label backgroundJobs.notNeededYet}}”, gdy nie miało nic do roboty. Wiele zadań zostaje w spoczynku na stałe. Zadanie dla funkcji, której nie używasz, nigdy nie działa.

## Strona zadania

Naciśnięcie wiersza otwiera stronę tego zadania. Mówi, do czego służy zadanie, a potem pokazuje:

- **{{label backgroundJobs.page.progress}}**: ile aktywności jest zrobionych z całości i, gdy działa, tempo oraz pozostały czas.
- **{{label backgroundJobs.page.limits}}**: jaki udział dziennych żądań do intervals.icu zadanie zużyło i kiedy się zeruje, wstrzymanie, gdy zatrzymał je serwer albo limit żądań, oraz zadanie, za którym czeka.
- **{{label backgroundJobs.errors.title}}**: co poszło nie tak, pogrupowane według powodu z liczbą. Naciśnięcie powodu otwiera aktywności, które z jego powodu zawiodły.
- **{{label backgroundJobs.page.runs}}**: najnowsze przebiegi, każdy z tym, kiedy działał, co zrobił, jak się skończył i ile trwał.

Pobieranie z Garmina oferuje Wstrzymaj i Anuluj przebieg, gdy działa. Wstrzymanie trwa, dopóki nie wznowisz, a Wznów idzie dalej od miesiąca, do którego pobieranie doszło. Anuluj przebieg kończy przejście i niczego nie wstrzymuje. Gdy Garmin odrzuca klucz, strona oferuje odnośnik do strony Garmina, gdzie klucz się wymienia.

Co robi każda kontrolka:

- **{{label backgroundJobs.controls.pause}}** zatrzymuje zadanie, żeby nie prosiło o więcej, dopóki go nie wznowisz.
- **{{label backgroundJobs.controls.resume}}** idzie dalej od miejsca, w którym stanęło.
- **{{label backgroundJobs.controls.runNow}}** uruchamia zadanie teraz, zamiast czekać na jego kolej.
- **{{label backgroundJobs.controls.cancelRun}}** kończy przebieg w następnym bezpiecznym punkcie. To, co traci anulowanie, zależy od zadania. Anulowane szukanie odcinków odrzuca dotychczasową pracę, anulowana kopia zapasowa odrzuca zapisywany plik, anulowana przebudowa uruchomi się znów przy następnym uruchomieniu, a anulowany import zachowuje to, co już zapisano.
- **{{label backgroundJobs.controls.retryFailed}}** prosi ponownie o aktywności, z których zadanie zrezygnowało.

Kontrolka, której nie można użyć, mówi dlaczego: zadanie czeka za innym, dopasowywanie tras jest wyłączone, nie ma nic do zrobienia, jesteś offline albo wylogowany, albo wstrzymanie trwa do czasu, który nazywa.

{{walk background-job-page}}

## Szczegóły przebiegu

Naciśnięcie przebiegu otwiera jego szczegóły:

- **{{label backgroundJobs.run.why}}**: powód zakończenia przebiegu i to, co zostawił na później, albo że nie zostawił niczego.
- **{{label backgroundJobs.run.when}}**: kiedy się zaczął i skończył oraz ile trwał.
- **{{label backgroundJobs.run.counts}}**: co podjął, dodał, zmienił, wycofał i co się nie udało, każde w jednostce, w której zadanie liczy, na przykład aktywności, odcinki, kafelki albo pliki. Licznik, którego zadanie nie mierzy, nie jest pokazany.

Synchronizacja nazywa aktywności, które dodała i zmieniła, liczy te, które zniknęły z intervals.icu, jako wycofane, i zostawia przebieg, nawet gdy tylko usuwała. Usunięte aktywności są nazwane we własnej historii aktywności.
- **{{label backgroundJobs.errors.title}}**: błędy, które zostawił, jak na stronie zadania.

{{walk background-job-run}}

Przebieg kończy się na jeden z tych sposobów:

- {{label backgroundJobs.run.end.finished}}.
- {{label backgroundJobs.run.end.dayShareSpent}}.
- {{label backgroundJobs.run.end.serverWait}}.
- {{label backgroundJobs.run.end.offline}}.
- {{label backgroundJobs.run.end.stopped}}.
- {{label backgroundJobs.run.end.appClosed}}.
- {{label backgroundJobs.run.end.outOfReach}}.
- Zawiódł, z nazwanym powodem.

Przebieg zapisany, zanim Veloq zaczął trzymać zakończenie każdego przebiegu, mówi „{{label backgroundJobs.run.end.unknown}}”.
