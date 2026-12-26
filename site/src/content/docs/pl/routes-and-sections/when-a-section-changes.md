---
title: Gdy odcinek albo trasa się zmienia
description: Dlaczego linia się przesuwa, dzieli, łączy albo znika, dlaczego może to potrwać kilka aktywności i jak czytać, co się zmieniło.
sidebar:
  order: 5
translatedFrom: cff8332c0a912a974892fecfe5dcccf3d6278865
claims:
  - says: A line that moves a little sideways, with its ends close to where they were, is redrawn at once. A larger move waits until several activities in a row draw it there.
    proof: modules/veloqrs/rust/tracematch/src/sections/identity.rs#RECUT_SIDEWAYS_M
  - says: A section that is no longer found is dissolved only after the same run of activities, so one activity cannot make it leave.
    proof: modules/veloqrs/rust/tracematch/src/sections/identity.rs#DEFAULT_K
  - says: A longer cut that leaves off more than a set share of a section's activities is separate ground, and splits off.
    proof: modules/veloqrs/rust/tracematch/src/sections/identity.rs#SPLIT_SHED_SHARE
  - says: When two sections turn out to be the same ground, one takes the other over, and a much shorter section does not take a much longer one's ground.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/sections/identity.rs#MERGE_SIZE_RATIO
  - says: A section that left keeps its ground for a number of arrivals, and ground that forms again within it comes back as the same section.
    proof: modules/veloqrs/rust/tracematch/src/sections/identity.rs#TOMBSTONE_HORIZON_STEPS
  - says: A re-cut recalculates the record when the old best time was set over a different extent.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/sections/history.rs#KIND_PR_REBASED
  - says: Putting a stored version back pins it, and the pin stays until the athlete lets go of it.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/sections/history.rs#KIND_REVERTED
  - says: The Sections tab of an activity shows the newest change that names the activity under the section's row, and the changes of sections with no row below the list.
    proof: src/features/activity/components/ActivitySectionsSection.tsx
  - says: A change on an activity opens the section's history at that entry, which stays marked.
    proof: src/features/routes/screens/SectionHistoryCard.tsx
  - says: A section that merged or dissolved keeps its history, and its page points to the section that took over.
    proof: src/features/routes/screens/SectionHistoryCard.tsx
  - says: A route's history records activities joining and leaving, taking in and merging into other routes, splitting and dissolving.
    proof: modules/veloqrs/rust/veloqrs/src/migrations/m20261224_160832_route_history.sql
---

Twoje odcinki nie są rysowane raz i zostawiane. Każda nowa aktywność to kolejny dowód, a od czasu do czasu dowody mówią, że linia została narysowana trochę krzywo. Veloq rysuje ją od nowa i zapisuje, dlaczego.

## Co zmienia odcinek

- **Linia się przesuwa.** Nowe aktywności leżą trochę obok starej linii, więc linia jest rysowana na nowo po nich. Odcinek to ten sam odcinek na nieco innym terenie.
- **Odcinek się dzieli.** Dłuższe cięcie jest przerysowaniem tylko wtedy, gdy zatrzymuje aktywności odcinka. Gdy pominęłoby więcej niż {{fact sections.splitShedPercent}} procent z nich, to osobny teren i odłącza się jako własny odcinek.
- **Dwa odcinki się łączą.** Dwie linie okazują się jednym kawałkiem terenu. Jeden przejmuje, a drugi zostaje w nim rozwiązany. Dużo krótszy odcinek nigdy nie przejmuje terenu dużo dłuższego.
- **Odcinek znika.** Teren przestaje być znajdowany, więc odcinek zostaje rozwiązany.

Odcinek możesz też zmienić sam, i to również trafia do jego historii. Opisuje to [Poprawianie odcinka](../fixing-a-section/).

## Dlaczego to trwa kilka aktywności

Jedna dziwna aktywność nie powinna przerysowywać twoich odcinków. Linia, która przesuwa się do {{fact sections.sidewaysWaitMetres}} metrów w bok, a jej końce ruszają się o mniej niż {{fact sections.endWaitMetres}} metrów, jest przerysowywana od razu. Wszystko większe czeka, aż poprosi o to {{fact sections.changeConfirmations}} aktywności z rzędu. Odcinek, który przestaje być znajdowany, jest rozwiązywany dopiero po takiej samej serii.

Zmiana pokazuje się więc kilka aktywności po pierwszym jej znaku. Zsynchronizuj bibliotekę za jednym razem, a skończy na tych samych liniach co taka synchronizowana aktywność po aktywności.

## Gdzie widać zmianę

Otwórz aktywność i stuknij kartę **{{label activityDetail.tabs.sections}}**. Odcinek, którego linia zmieniła się przy tej aktywności, mówi o tym w jednej linii pod swoim rzędem. Odcinek bez rzędu w aktywności wymienia swoją zmianę w karcie **{{label sectionHistory.changesTitle}}** pod listą.

Stuknij zmianę, żeby otworzyć **{{label sectionHistory.title}}** odcinka. Wpis, z którego przyszedłeś, jest zaznaczony, a strona przewija się do niego. Na tę samą stronę dojdziesz z menu odcinka.

{{walk activity-section-change}}

Aktywność była przy zmianie. Nie spowodowała jej, więc linia mówi, co stało się z odcinkiem, a nie kto to zrobił.

## Czytanie przed i po oraz przypinanie linii

Każdy wpis mówi, co się zmieniło, a gdy może, także dlaczego: końce leżą teraz tam, gdzie zawraca większość twoich aktywności, albo pas został odrzucony, bo pokrywa go niewiele aktywności. Pod nim są wymienione aktywności, które przyszły po zmianie.

Wpis o ponownym cięciu ma przycisk **{{label sectionHistory.beforeAndAfter}}**. Rysuje on starą i nową linię same na mapie, więc widzisz, gdzie się rozchodzą. Wpis z jedną linią ma zamiast tego **{{label sectionHistory.showOnMap}}**.

Ponowne cięcie może przesunąć rekord. Gdy stary najlepszy czas ustanowiono na innym zasięgu, rekord jest liczony od nowa dla obecnego początku i końca odcinka, a wpis o tym mówi. Serie drobnych przerysowań, które niczego nie przesunęły, są zwinięte w jedną wyciszoną linię, jak opisuje [Czytanie odcinka](../reading-a-section/).

**Co trzyma przypięcie.** Historia przechowuje zapisane wersje linii. **{{label sectionHistory.revert}}** przywraca jedną z nich i najpierw pyta. Odcinek jest wtedy przypięty do tej linii, a wykrywanie zostawia go tam, dopóki nie stukniesz **{{label sectionHistory.unpin}}**. Odpięcie też trafia do historii, a od tej chwili wykrywanie znów rysuje linię.

{{walk section-history}}

## Dokąd idą odcinki, które znikają

Odcinek, który się połączył albo został rozwiązany, nie jest usuwany. Jego strona otwiera się na historii, która mówi, co się z nim stało. Połączony odcinek wskazuje ten, który go przejął, a odcinek z zapisaną linią można przywrócić. Gdy teren uformuje się ponownie w ciągu {{fact sections.returnArrivals}} przybyć od zniknięcia odcinka, wraca jako ten sam odcinek, z nazwą i historią.

Odcinki zastąpione przez aktualizację aplikacji też są zachowane. Są wymienione pod **{{label sectionHistory.seeRetired}}**, w ustawieniach tras i odcinków, a przywrócenie jednego oddaje go takim, jaki był.

{{walk settings-routes-and-sections}}

## Trasy

Trasa to grupa całych aktywności, więc jej zmiany dotyczą tego, kto w niej jest. Jej historia mówi, kiedy aktywność dołączyła albo odeszła, kiedy trasa wchłonęła inną trasę albo połączyła się z inną, kiedy odłączyła się od niej trasa, kiedy przesunęła się jej aktywność wzorcowa i kiedy została rozwiązana. Dołączająca aktywność pokazuje, jak dobrze pasowała. Regułę podaje [Jak dopasowywane są trasy](../advanced/how-routes-are-matched/).

Trasa, która się połączyła, zachowuje historię, a jej strona wskazuje trasę, która ją wchłonęła. Historię trasy otwierasz z jej strony, tak samo jak dla odcinka.
