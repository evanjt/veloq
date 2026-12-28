---
title: "Zadania w tle"
description: "Co wylicza ekran zadań w tle, co pokazuje strona zadania i co szczegóły przebiegu mówią o tym, jak się skończył."
sidebar:
  order: 1
translatedFrom: 93e30a2f78e88a8b4adebefce3ec1ff0c6138069
claims:
  - says: The screen opens with a headline saying whether anything needs you and how many jobs run and wait, then lists what needs you, what runs, what waits and the recent runs that changed something.
    proof: src/features/settings/components/BackgroundJobsActivityBar.tsx#BackgroundJobsList
  - says: All jobs starts folded and lists every other job in groups, each with its last run or that it is not needed yet.
    proof: src/features/settings/components/BackgroundJobsActivityBar.tsx#BackgroundJobsList
  - says: A job's page shows its progress, what limits it, its errors grouped by reason and its last runs, and opens from the job's row.
    proof: src/features/settings/components/BackgroundJobPage.tsx#BackgroundJobPage
  - says: A job's page has a Source section that names the service the job gets its data from, or says it works on the phone and asks no service, and says when the weather intervals.icu holds comes with the job's data.
    proof: src/features/settings/components/BackgroundJobPage.tsx#Source
  - says: The limits section shows the share of the day's requests used, a hold, and the job it waits behind.
    proof: src/features/settings/components/BackgroundJobPage.tsx#Limits
  - says: Each error reason on a job's page opens the activities that failed for it.
    proof: src/features/settings/components/BackgroundJobPage.tsx#BackgroundJobErrors
  - says: An activity a download failed on can be left alone from its row, and the ones left alone are counted at the foot of the errors, where each can be asked for again.
    proof: src/features/settings/components/JobErrorActivities.tsx#JobLeftAloneActivities
  - says: Each run in the last runs opens a detail page for that run.
    proof: src/features/settings/components/BackgroundJobPage.tsx#RunRow
  - says: The backup reads running while it writes or sends a copy, waits while a destination is still owed one, and needs you only for a failure the Backup & restore screen names too.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/job_registry.rs
  - says: A destination that refuses the sign-in, is full or cannot be reached needs you at once, and one that did not answer only after three days.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/backup_destinations.rs
  - says: A waiting backup row says how many copies are still to send, and a failed one names each destination it could not reach.
    proof: src/features/settings/components/BackgroundJobsActivityBar.tsx#JobRowView
  - says: The backup's page lists each destination as sent with its time or owed since a date, and Send again retries the copies owed.
    proof: src/features/settings/components/BackgroundJobPage.tsx#BackupDestinations
  - says: A run's detail shows why it ended, when it started and finished, how long it took, the counts of what it did in the job's own units, what it touched by name, and a row to the job's page.
    proof: src/features/settings/components/JobRunDetail.tsx
  - says: A run lists what it touched in groups, each with its true count, the first fifty and a row for the rest, and each row opens the section change, route, activity or recording it names.
    proof: src/features/settings/components/JobRunGroups.tsx#RunRow
  - says: A run's sections and routes are the changes written under its key, so a change made outside the run in the same second is not one of them.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/sections/history/pooled.rs#run_changes
  - says: A run's failures are its own failed items, and stay after a later run gets them through.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/job_runs/items.rs#run_failures
  - says: A job's page loads its older runs a page at a time.
    proof: src/features/settings/components/BackgroundJobPage.tsx#BackgroundJobPage
  - says: A run ends because it finished, the day's share was used up, the server asked it to wait, the connection was lost, it was stopped, the app closed, some items were out of reach, or it failed with a reason.
    proof: src/features/settings/lib/runEnd.ts
  - says: A run's detail says how many items it left for a later run, or that it left none.
    proof: src/features/settings/lib/runEnd.ts#runLeftLine
  - says: A rebuild whose counts wait on elevation says so in place of its counts.
    proof: src/features/settings/components/JobRunDetail.tsx
  - says: A run recorded before the end was kept says the end was not recorded.
    proof: src/features/settings/lib/runEnd.ts#runEndLine
  - says: Working out activity figures works out each activity's best efforts, zone times, curve figures and map line from what is stored, and counts the activities still missing any of them.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/activity_figures.rs#owed_count
  - says: While the library copy is owed or running, the sync, section finding, the downloads and the figures wait on it by name, and the copy cannot be stopped.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/job_registry.rs#copy_holds
  - says: The library check's page says when the last check ran and what it found, with the rebuilt indexes and SQLite's report lines behind Technical details.
    proof: src/features/settings/components/BackgroundJobPage.tsx#LibraryCheckSummary
  - says: The full log opens from the last row of the screen and lists every run with the changes it made, every change no run made, the alerts for new activities, the Garmin checks, the rebuilds, the updates, the restores and the clears of derived data, newest first, by day.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/screens/full_log.rs#library_log
  - says: The full log narrows to sections, routes, activities, downloads, backups or problems, and hides what changed nothing until its switch is on.
    proof: src/features/settings/components/LibraryLog.tsx#LibraryLog
  - says: A job's page opens the full log on that job's runs alone.
    proof: src/features/settings/components/BackgroundJobPage.tsx#BackgroundJobPage
  - says: The full log says when it begins, and a restored backup starts it again.
    proof: src/features/settings/components/LibraryLog.tsx#LibraryLog
  - says: The original files job says why it downloads and says a wait once, under the title, with the share it spent shown under Limits.
    proof: src/features/settings/components/BackgroundJobPage.tsx#pageWaitLine
---

Rzadko musisz cokolwiek robić. Veloq wykonuje część pracy bez proszenia: pobiera nowe aktywności, ściąga brakujące im odczyty, znajduje twoje odcinki i zapisuje kopie zapasowe. Ekran zadań w tle mówi, czy cokolwiek z tego potrzebuje ciebie, potem co działa, a co czeka.

## Otwieranie ekranu

Znak zadań w tle siedzi w pasku tytułu Głównej, Kondycji, Analiz, Mapy i Ustawień. Naciśnij go, a pasek, który z niego wyrasta, otworzy ekran.

## Nagłówek

Ekran otwiera się jedną linią. **{{label backgroundJobs.headlineNothing}}** znaczy, że żadne zadanie nie czeka na ciebie. W przeciwnym razie czyta się na przykład „1 zadanie cię potrzebuje”. Pod nią druga linia zlicza, co działa, a co czeka, na przykład „2 działają, 3 czekają”.

{{walk background-jobs}}

## Czego każdy blok od ciebie chce

- **{{label backgroundJobs.needsYou}}**: zadanie, które zatrzymało się wcześniej, takie wstrzymane przez odrzucony klucz Garmina albo automatyczna podmiana Garmina po tym, jak sama się wyłączyła. Otwórz je i użyj kontrolki, którą oferuje. Nic innego na ekranie nie prosi cię o działanie.
- **{{label backgroundJobs.runningNow}}**: zadania, które teraz pracują, z paskiem i licznikiem. Nie potrzebują niczego od ciebie.
- **{{label backgroundJobs.waitingBlock}}**: zadania z zaległą pracą, które ruszają same, gdy zeruje się dzienny udział żądań, gdy znów jesteś online albo gdy inne zadanie się skończy. Każdy wiersz mówi, na co czeka.
- **{{label backgroundJobs.recent}}**: trzy ostatnie przebiegi, które coś dodały, zmieniły albo usunęły. Naciśnięcie jednego otwiera ten przebieg.

Zadanie pojawia się tylko w jednym bloku. Zadanie, które wstrzymałeś, czyta się **{{label backgroundJobs.row.paused}}** i siedzi pod Wszystkimi zadaniami, dopóki go nie wznowisz.

## Wszystkie zadania

**{{label backgroundJobs.allJobs}}** zaczyna zwinięte. Otwórz je, żeby zobaczyć każde inne zadanie, w grupach **{{label backgroundJobs.group.syncAndDownloads}}**, **{{label backgroundJobs.group.sectionsAndRoutes}}**, **{{label backgroundJobs.group.libraryUpkeep}}**, **{{label backgroundJobs.group.maps}}** i **{{label backgroundJobs.group.backupsAndExports}}**. Każdy wiersz mówi, kiedy zadanie ostatnio działało, albo „{{label backgroundJobs.notNeededYet}}”, gdy nie miało nic do roboty. Wiele zadań zostaje w spoczynku na stałe. Zadanie dla funkcji, której nie używasz, nigdy nie działa.

## Po aktualizacji albo przywróceniu

Dwa zadania w **{{label backgroundJobs.group.libraryUpkeep}}** mają pracę tylko wtedy, gdy aktualizacja albo przywrócenie jakąś zostawi. Przez resztę czasu odpoczywają.

| Zadanie | Co robi |
| --- | --- |
| **{{label backgroundJobs.jobTitle.activityFigures}}** | Wylicza najlepsze wysiłki, czasy w strefach, wartości krzywych i linię mapy aktywności zapisanych, zanim Veloq je trzymał, z tego, co już jest na twoim telefonie. Jego pasek liczy aktywności. **{{label backgroundJobs.controls.runNow}}** uruchamia je od razu. |
| **{{label backgroundJobs.jobTitle.libraryCopy}}** | Przenosi resztę twojej biblioteki po przebudowie. Czekają na nie synchronizacja, szukanie odcinków i pobierania, a ich wiersze je nazywają. Nie można go zatrzymać, bo pobrałyby ponownie to, co ono przenosi. |

## Strona zadania

Naciśnięcie wiersza otwiera stronę tego zadania. Mówi, do czego służy zadanie, a potem pokazuje:

- **{{label backgroundJobs.page.progress}}**: ile aktywności jest zrobionych z całości i, gdy działa, tempo oraz pozostały czas.
- **{{label backgroundJobs.page.limits}}**: jaki udział dziennych żądań do intervals.icu zadanie zużyło i kiedy się zeruje, wstrzymanie, gdy zatrzymał je serwer albo limit żądań, oraz zadanie, za którym czeka.
- **{{label backgroundJobs.page.source.intervalsIcu}}**: sekcja Źródło nazywa usługę, z której zadanie bierze dane: intervals.icu, Garmin, serwer kafelków map albo miejsca, które wybrałeś na kopie zapasowe. Zadanie, które o nic usługi nie pyta, czyta „{{label backgroundJobs.page.source.thisDevice}}”. Synchronizacja, pobierania odczytów i wysokości oraz ponowne pobranie czytają też „{{label backgroundJobs.page.source.weather}}”. Pogoda przychodzi razem z danymi aktywności, które intervals.icu już przysyła. Żadne zadanie jej nie wyszukuje.
- **{{label backgroundJobs.errors.title}}**: co poszło nie tak, pogrupowane według powodu z liczbą. Naciśnięcie powodu otwiera aktywności, które z jego powodu zawiodły.
- **{{label backgroundJobs.page.runs}}**: najnowsze przebiegi, każdy z tym, kiedy działał, co zrobił, jak się skończył i ile trwał. **{{label backgroundJobs.page.olderRuns}}** wciąga te sprzed nich.

Oczekiwanie jest mówione raz, pod tytułem, na przykład „Dzienny limit pobrań zużyły inne dane aktywności, wznowi się o 11:18”. **{{label backgroundJobs.page.limits}}** trzyma wykorzystany udział i czas zerowania, a kontrolka, której nie można użyć, podaje własny powód.

**{{label backgroundJobs.jobTitle.originalFiles}}** mówi, po co istnieje: od wersji 0.5 Veloq trzyma na telefonie plik oryginalny każdej aktywności, więc twoja biblioteka jest twoja do kopiowania. Pliki przychodzą po kilka naraz w tle i nic innego na nie nie czeka.

### Zostawianie nieudanej aktywności w spokoju

Niektóre aktywności nigdy się nie pobiorą: serwer odmawia ich za każdym razem albo pliku nie da się odczytać. Przy pobieraniach śladu, odczytów, wysokości i pliku oryginalnego każda aktywność na liście błędów ma **{{label backgroundJobs.errors.leaveAlone}}**. Zadanie przestaje wtedy o nią prosić i przestaje liczyć ją jako błąd, a **{{label backgroundJobs.controls.retryFailed}}** ją pomija. Nic nie jest usuwane.

Aktywności zostawione w spokoju są policzone na dole błędów. Naciśnięcie tej linii wymienia je, każdą z **{{label backgroundJobs.errors.askAgain}}**, które przywraca ją między błędy. Nowa wersja aktywności w intervals.icu przywraca ją sama.

Pobieranie z Garmina oferuje Wstrzymaj i Anuluj przebieg, gdy działa. Wstrzymanie trwa, dopóki nie wznowisz, a Wznów idzie dalej od miesiąca, do którego pobieranie doszło. Anuluj przebieg kończy przejście i niczego nie wstrzymuje. Gdy Garmin odrzuca klucz, strona oferuje odnośnik do strony Garmina, gdzie klucz się wymienia.

**{{label backgroundJobs.jobTitle.garminSwap}}** ma wiersz pod **{{label backgroundJobs.group.syncAndDownloads}}** tylko wtedy, gdy w funkcjach eksperymentalnych wybrano aktualizację z Garmina. **{{label backgroundJobs.controls.pause}}** i **{{label backgroundJobs.controls.resume}}** wyłączają i włączają automatyczną podmianę, tym samym przełącznikiem co na stronie Garmina, a **{{label backgroundJobs.controls.runNow}}** od razu przegląda ostatnie 48 godzin importów z Garmina. Gdy Garmin albo intervals.icu odmawia podmiany, przełącznik wyłącza się sam, wiersz przenosi się do **{{label backgroundJobs.needsYou}}**, a jego strona mówi dlaczego. Wznów włącza ją znowu.

Co robi każda kontrolka:

- **{{label backgroundJobs.controls.pause}}** zatrzymuje zadanie, żeby nie prosiło o więcej, dopóki go nie wznowisz.
- **{{label backgroundJobs.controls.resume}}** idzie dalej od miejsca, w którym stanęło.
- **{{label backgroundJobs.controls.runNow}}** uruchamia zadanie teraz, zamiast czekać na jego kolej. Jest oferowane także po anulowaniu, przy przebudowie, mapie offline i wysyłaniu nagrań.
- **{{label backgroundJobs.controls.cancelRun}}** kończy przebieg w następnym bezpiecznym punkcie. To, co traci anulowanie, zależy od zadania. Anulowane szukanie odcinków odrzuca dotychczasową pracę, anulowana kopia zapasowa odrzuca zapisywany plik, anulowana przebudowa czeka, aż naciśniesz **{{label backgroundJobs.controls.runNow}}** albo do następnego uruchomienia, a anulowany import zachowuje to, co już zapisano.
- **{{label backgroundJobs.controls.slowerPace}}** wraca z nadrabiania po aktualizacji do wolniejszego tempa, które mieści się w dziennym limicie.
- **{{label backgroundJobs.controls.retryFailed}}** prosi ponownie o aktywności, z których zadanie zrezygnowało.
- **{{label backgroundJobs.controls.downloadMoreToday}}** pozwala zadaniu plików oryginalnych sięgnąć po to, co zostało z dzisiejszych żądań, ponad jego zwykłą dzienną porcję, i od razu zaczyna przebieg. Linia pod nim mówi, ile więcej zużywa. Gdy dziś nie ma miejsca, jest wyszarzone z godziną zerowania dnia. Jest na stronie plików oryginalnych i pod Doganianiem w Kopii zapasowej.

Kontrolka, której nie można użyć, mówi dlaczego: zadanie czeka za innym, dopasowywanie tras jest wyłączone, nie ma nic do zrobienia, jesteś offline albo wylogowany, albo wstrzymanie trwa do czasu, który nazywa.

{{walk background-job-page}}

## Kopia zapasowa

Zadanie kopii działa, gdy Veloq zapisuje plik kopii na telefonie i gdy wysyła kopię do każdego miejsca docelowego. Zapisanie pliku to nie koniec. Miejsce docelowe, które nie przyjęło swojej kopii, nie pozwala zadaniu czytać się jako zrobione:

- Dopóki kopia jest jeszcze należna, zadanie czeka, a następna synchronizacja, uruchomienie albo ponowne połączenie wysyła ją znowu. Offline czeka na połączenie.
- Miejsce docelowe, które odmawia logowania, jest pełne albo jest nieosiągalne w swoim folderze lub ścieżce, potrzebuje cię od razu. Zadanie przechodzi do bloku potrzebuje cię i nazywa to miejsce.
- Miejsce docelowe, które nie odpowiedziało, potrzebuje cię dopiero po trzech dniach porażek, więc noc offline nigdy nie jest czerwona. Ekran Kopii zapasowej i przywracania daje tę samą odpowiedź.

Na własnej stronie kopii **{{label backgroundJobs.page.destinations}}** wymienia każde miejsce docelowe. To, które przyjęło kopię, czyta się wysłane, z godziną. To, któremu kopia jest należna, czyta się należne od daty, z **{{label backgroundJobs.page.sendAgain}}**, które ponawia należne kopie. **{{label backgroundJobs.page.backupSettings}}** otwiera ustawienia kopii, gdzie wybierasz miejsca docelowe.

Anuluj przebieg zatrzymuje też wysyłanie, gdy miejsce docelowe w toku jest skończone. Miejsca, do których nie dotarł, nadal są winne swoją kopię.

## Szczegóły przebiegu

Naciśnięcie przebiegu otwiera jego szczegóły:

- **{{label backgroundJobs.run.why}}**: powód zakończenia przebiegu i to, co zostawił na później, albo że nie zostawił niczego.
- **{{label backgroundJobs.run.when}}**: kiedy się zaczął i skończył oraz ile trwał.
- **{{label backgroundJobs.run.counts}}**: co podjął, dodał, zmienił, wycofał i co się nie udało, każde w jednostce, w której zadanie liczy, na przykład aktywności, odcinki, kafelki albo pliki. Licznik, którego zadanie nie mierzy, nie jest pokazany. Przebudowa, której liczby czekają na wysokość, pokazuje **{{label backgroundJobs.run.countsOwed}}** zamiast nich, dopóki pobieranie się nie skończy.
- **{{label backgroundJobs.run.size}}**: dla zadania, które działa w częściach, **{{label backgroundJobs.run.partLabel}}**, którą wzięło (zapis, aktywności albo samopoczucie kopii, grunt albo teren mapy offline) i **{{label backgroundJobs.run.bytes}}**, w jednostkach dziesiętnych. Wiersz przebiegu na stronie zadania pokazuje te same dwie w jednej linii. Przebieg sprzed tego, jak Veloq je zaczął trzymać, nie pokazuje żadnej.
- **{{label backgroundJobs.run.phases}}**: dla przebiegu, który mierzył swoje kroki, każdy krok w kolejności, w jakiej szedł, z czasem, który zajął. Krok krótszy niż sekunda tak mówi.

Synchronizacja nazywa aktywności, które dodała i zmieniła, liczy te, które zniknęły z intervals.icu, jako wycofane, i zostawia przebieg, nawet gdy tylko usuwała. Usunięte aktywności są nazwane we własnej historii aktywności.

Pod liczbami przebieg nazywa to, czego dotknął, po jednej grupie na każdy rodzaj rzeczy i to, co z nim zrobił. **{{label backgroundJobs.run.groups.trigger}}** nazywa aktywności, które go obudziły. Odcinki i trasy, które uformował, przeciął na nowo, scalił albo rozwiązał, pochodzą z ich własnych historii, więc odcinek, który przeciąłeś ręcznie w tej samej sekundzie, zostaje twój i nie jest wymieniony jako przebiegu. Każda grupa podaje swoją pełną liczbę i pierwszych 50, a **{{label backgroundJobs.run.showMore}}** wciąga resztę.

Naciśnięcie odcinka otwiera dokładnie tę zmianę w historii odcinka, co działa także dla odcinka, którego już nie ma. Trasa, aktywność i nagranie otwierają własne strony. Aktywność usunięta od tego czasu jest wymieniona z nazwy i niczego nie otwiera.

Błędy importu nazywają własny powód pliku: to nie aktywność, trasa, zmieniony od skanowania, pominięty, nie zdekodował się, zaszyfrowany, zbyt duży albo nieobsługiwany format. Przebieg, który dotknął importu, otwiera wpisy tego importu.

To, co zawiodło, jest własną listą przebiegu: każdy element z powodem porażki, nadal tam po tym, jak późniejszy przebieg go przeprowadzi. Przebieg sprzed tego, jak Veloq zaczął trzymać to, czego każdy przebieg dotknął, mówi „{{label backgroundJobs.run.notListed}}” i zamiast tego pokazuje **{{label backgroundJobs.errors.title}}** wciąż stojące z jego czasu.

**{{label backgroundJobs.run.openJob}}** zabiera cię na stronę zadania, gdzie są jego kontrolki.

{{walk background-job-run}}

Przebieg kończy się na jeden z tych sposobów:

- {{label backgroundJobs.run.end.finished}}.
- {{label backgroundJobs.run.end.dayShareSpent}}.
- {{label backgroundJobs.run.end.serverWait}}.
- {{label backgroundJobs.run.end.offline}}.
- {{label backgroundJobs.run.end.stopped}}.
- {{label backgroundJobs.run.end.appClosed}}.
- {{label backgroundJobs.run.end.outOfReach}}.
- {{label backgroundJobs.run.end.storageFull}}, dla mapy offline.
- Zawiódł, z nazwanym powodem.

Przebieg zapisany, zanim Veloq zaczął trzymać zakończenie każdego przebiegu, mówi „{{label backgroundJobs.run.end.unknown}}”.

## Co znalazło sprawdzenie biblioteki

Strona sprawdzenia biblioteki otwiera się zdaniem o ostatnim sprawdzeniu: kiedy było i czy nie znalazło nic złego, odbudowało indeks, znalazło wiersze łamiące reguły biblioteki, znalazło uszkodzenie, albo nie mogło działać i spróbuje ponownie. Odbudowane indeksy i linie zgłoszone przez SQLite siedzą za **Szczegóły techniczne**.

Przebudowa biblioteki, która nie mogła zachować niektórych aktywności, ma wiersz na tej stronie. Stuknij go, żeby zobaczyć, co przepadło, każdą aktywność według dnia, sportu i źródła.

## Pełny dziennik

**{{label backgroundJobs.log.open}}**, ostatni wiersz na ekranie, otwiera wszystko, czym Veloq się zajmował, od najnowszego i pogrupowane według dni. Przebieg oraz odcinki, trasy i aktywności, które zmienił, tworzą jeden wpis. Zmiana, której żaden przebieg nie zrobił, stoi sama: odcinek, któremu zmieniłeś nazwę, aktywność, którą zabrało twoje źródło. Alerty o nowych aktywnościach, sprawdzenia Garmina, odbudowany plik biblioteki, aktualizacja aplikacji, przywrócona kopia i wyczyszczenie danych pochodnych dostają po linii.

Chipy u góry zawężają do **{{label backgroundJobs.log.filter.sections}}**, **{{label backgroundJobs.log.filter.routes}}**, **{{label backgroundJobs.log.filter.activities}}**, **{{label backgroundJobs.log.filter.downloads}}**, **{{label backgroundJobs.log.filter.backups}}** albo **{{label backgroundJobs.log.filter.problems}}**. Przebiegi, które niczego nie zmieniły, i drobiazgi trzymają się z boku, dopóki nie włączysz **{{label backgroundJobs.log.showQuiet}}**. **{{label backgroundJobs.log.showOlder}}** wciąga wpisy sprzed pokazanych.

Naciśnięcie wpisu otwiera to, czego dotyczy: przebieg otwiera swoje szczegóły, a odcinek, trasa albo aktywność otwiera własną stronę. Ta, której biblioteka już nie trzyma, jest zwykłym tekstem i niczego nie otwiera.

Strona zadania kończy się **{{label backgroundJobs.log.openJob}}**, który otwiera dziennik tylko na przebiegach tego zadania.

Stopka mówi, kiedy dziennik się zaczyna. Dziennik należy do biblioteki na tym telefonie i żadna kopia go nie niesie, więc przywrócona kopia zaczyna go od nowa. Wylogowanie go opróżnia.
