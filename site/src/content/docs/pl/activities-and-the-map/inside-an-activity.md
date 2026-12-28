---
title: "W środku aktywności"
description: "Mapa za arkuszem, karty na nim, karty statystyk i skąd pochodzi każda liczba."
sidebar:
  order: 4
translatedFrom: bae1423468555cf1ca8e32ba2f0eafc8fb8966eb
claims:
  - says: An activity opens as a map with a sheet that rests at Peek, Half or Full, and as one plain page when it has no track.
    proof: src/features/activity/components/ActivityDetailScreenContent.tsx
  - says: The tabs are Charts always, Exercises for strength, Lengths for pool swims, and Route and Sections for activities with GPS when route matching is on.
    proof: src/features/activity/components/ActivityDetailCard.tsx
  - says: Map layers on an activity holds the style, 3D, colour by gradient, and the heatmap, sections and routes around it.
    proof: src/features/maps/components/DetailMapLayers.tsx
  - says: Colour by gradient uses steps at 2, 5 and 10 percent, not a smooth ramp.
    proof: src/features/maps/lib/divergingStep.ts
  - says: The overflow menu in the header holds Edit this screen once the charts have blocks to arrange, as the section, route and fitness screens do.
    proof: src/features/activity/components/ActivityOverflowMenu.tsx
  - says: The stat cards are load, power, heart rate, cadence, speed, new ground, energy and conditions, and a card whose stream is already drawn as a lane is left out.
    proof: src/features/activity/lib/statListLayout.ts
  - says: When critical speed moves, the pace card of that run or swim gives the step, as the power card does for an eFTP step.
    proof: src/features/activity/components/stats/useActivityStats.ts
  - says: The sections tab marks a section on the map on the first tap and opens it on the second.
    proof: src/features/activity/components/ActivitySectionsSection.tsx
  - says: A Where it is row at the foot of the first tab names the places that hold the activity, or the one that needs a look, and opens a list of every place with its status, what it gave and what can be done there.
    proof: src/features/activity/components/ActivityPlaces.tsx
  - says: intervals.icu reads as checked on the day its whole list last named the activity, uploaded on the day it read an upload back, and no longer there from the day the activity left its list.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/screens/places.rs#activity_places
  - says: Under the places the list shows a Changes group of what Veloq recorded about the activity, a day's repeats of one figure folded into the first value before and the last after, and says none have been recorded when it holds none.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/screens/places.rs#changes_read
  - says: When the activity produced a notification, the charts tab shows, under the stat cards, the notification as it was sent and the figures it was judged on.
    proof: src/features/activity/components/ActivityNotificationClaim.tsx#ActivityNotificationClaim
  - says: An activity recorded from a followed plan shows, on its charts tab, one row a step with what it planned and what was done, its time and the plain average in each target's measure, and a step after the end reads Not reached. An activity that kept no step log lists its paired entry's planned steps on their own, and its laps are never lined up with them.
    proof: src/features/activity/components/ActivityPlanSteps.tsx#ActivityPlanSteps
  - says: The Conditions card's temperature is the weather intervals.icu holds for the activity when it has one, and a device sensor reading names the device sensor instead.
    proof: src/features/activity/components/stats/useActivityStats.ts
  - says: The Conditions card's details list the range, strongest gust and direction from the weather series intervals.icu holds, each only when that series is held.
    proof: src/features/activity/components/stats/useActivityStats.ts
---

Stuknij kartę w kanale, a aktywność się otworzy.

{{walk tab-feed}}

## Mapa i arkusz

Ślad leży na mapie, a nad nim jest arkusz. Arkusz zatrzymuje się na trzech wysokościach, **{{label maps.sheetStop.peek}}**, w połowie i na pełną wysokość, więc możesz czytać liczby i nadal widzieć, gdzie byłeś. Przeciągaj go między nimi. Aktywność bez śladu, sesja na siłowni albo jazda na trenażerze to jedna zwykła strona.

{{walk activity-sheet}}

Na tablecie albo w wystarczająco szerokim oknie arkusz leży obok mapy zamiast nad nią.

Trzy kropki w nagłówku trzymają akcje aktywności. **{{label layout.editTitle}}** otwiera edytor wykresów, kart statystyk i stref, gdy wykresy mają już bloki do ułożenia. Zobacz [dostosowanie ekranów](../making-the-screens-yours/).

## Przyciski mapy

**{{label maps.layers}}** zawiera to, co rysuje mapa:

- styl mapy: jasny, ciemny albo satelitarny;
- teren 3D;
- **{{label maps.colorByGradient}}**, gdy aktywność ma wysokość. Koloruje ślad stopniami: płasko do 2 procent, potem 2 do 5, 5 do 10 i powyżej 10, chłodno na zjazdach i ciepło pod górę; <!-- figure: the step edges in maps/lib/divergingStep.ts -->
- **mapa cieplna**, **odcinki** i **trasy** wokół tej aktywności. Wszystkie trzy zaczynają wyłączone, a Veloq pamięta twój wybór osobno dla map aktywności, odcinka i trasy.

{{walk activity-layers}}

Obok jest przycisk mapy na pełnym ekranie i kompas, który pojawia się, gdy obrócisz lub przechylisz mapę. Stuknij odcinek albo dopasowaną trasę na mapie, a otworzy się jej karta, z arkuszem podniesionym z najniższej wysokości.

Jakikolwiek styl, 3D albo kamerę zostawisz przy wyjściu z aktywności, zostaje zapamiętany dla tej aktywności. Wyjdź z 3D po poruszeniu kamery, a obraz w kanale zostanie narysowany z niej od nowa, z możliwością cofnięcia.

## Karty

- **{{label activityDetail.tabs.charts}}** jest zawsze. Zobacz [czytanie wykresów](../reading-the-charts/).
- **Ćwiczenia** to pierwsza karta sesji siłowej.
- **Długości** to karta pływania na basenie: tabela według stylu i każda długość.
- **{{label activityDetail.tabs.route}}** porównuje tę aktywność z innymi na tej samej trasie albo mówi, że nie ma jeszcze dopasowania. Pod nią **{{label routeHistory.changesTitle}}** wymienia każdą zmianę trasy, która wymienia tę aktywność, na przykład dołączenie do trasy albo ruch trasy, z której ją narysowano, razem z dopasowaniem z chwili dołączenia. Trasa, która od tego czasu się scaliła, nadal wymienia swoje zmiany. Stuknij jedną, żeby otworzyć ją w historii tej trasy.
- **{{label activityDetail.tabs.sections}}** ma kartę dla każdego odcinka, który aktywność przecina, a przy każdej mały wykres twoich czasów. Górna linia zlicza rekordy, szybsze i wolniejsze, a potem mówi, ile odcinków się zmieniło, że żaden, albo że jeszcze sprawdza. Stuknij kartę raz, żeby zaznaczyć ją na mapie, i drugi raz, żeby ją otworzyć. Przesuń ją palcem, żeby usunąć ją z tej aktywności, z możliwością cofnięcia. Gdy linia odcinka została wycięta na nowo albo jego rekord się przesunął wokół tej aktywności, karta mówi o tym jedną linią pod wykresem. Stuknij tę linię, żeby otworzyć historię odcinka w miejscu wpisu. Pod kartami **{{label sectionHistory.changesTitle}}** trzyma zmiany bez karty nad sobą, na przykład odcinek, którego już nie ma, z powodem i rekordem. Mówi, gdzie aktywność była w okolicy zmiany, nigdy że ją spowodowała.

Karty trasy i odcinków pojawiają się dla aktywności z GPS i tylko przy włączonym dopasowywaniu tras. Zobacz [trasy i odcinki](../../routes-and-sections/).

## Dlaczego dostałeś powiadomienie

Aktywność, która wywołała powiadomienie, pokazuje pod kartami statystyk na karcie wykresów **{{label activity.notificationClaim.title}}**. Zawiera powiadomienie takie, jakie wysłano, i liczby, według których je oceniono: twój czas na odcinku wobec czasu do pobicia albo waty progu. Jeśli dopasowanie trasy nie było jeszcze rozstrzygnięte, gdy wysłano powiadomienie, mówi o tym. Aktywność, która nie wywołała żadnego, nic nie pokazuje.

## Plan, który wykonywała

Aktywność, którą Veloq nagrał podczas wykonywania planu, pokazuje **{{label activityDetail.planSteps.title}}** na karcie wykresów, po jednym wierszu na krok, w kolejności planu. **{{label activityDetail.planSteps.planned}}** to czas albo dystans kroku i jego cel tak, jak napisał go plan. **{{label activityDetail.planSteps.done}}** to czas trwania kroku i zwykła średnia strumienia w mierze celu: waty, tętno albo tempo. Krok, do którego nagranie nie dotarło, czyta się **{{label activityDetail.planSteps.notReached}}**. Nic nie jest oceniane, odhaczane ani kolorowane.

Tylko nagranie, które szło za krokami, wie, gdzie każdy z nich był. Każda inna aktywność, która ma wpis planu z krokami, pokazuje drugą listę **{{label activityDetail.planSteps.title}}** z samymi zaplanowanymi krokami wpisu, każdy z czasem albo dystansem, a jej okrążenia zostają na własnej liście. Żaden wiersz nie łączy kroku z okrążeniem, nawet gdy liczby się zgadzają.

## Karty statystyk

Pod wykresami są karty obciążenia treningowego, mocy, tętna, kadencji, prędkości lub tempa, nowego terenu, energii i warunków. Karta pojawia się, gdy aktywność ma daną liczbę, a pomijana jest, gdy jej strumień jest już pasem wykresu. Stuknij kartę, żeby zobaczyć arkusz za nią: maksimum, liczby obok niego, a dla tętna tętno spoczynkowe i zmienność tego dnia.

Bieg albo pływanie, które przesunęły twoją prędkość krytyczną, pokazuje ten krok na karcie tempa, zamiast maksimum: **{{label statsScreen.criticalSpeed}}**, osiągnięte tempo i o ile sekund przesunęło tempo. Krok eFTP aktywności kolarskiej pojawia się tak samo na jej karcie mocy. Krok, który zostawia wypisane tempo bez zmian, nie jest pokazywany. Spadek jest pokazany takim, jaki jest.

Kilka z nich mówi, skąd pochodzą:

- **Wymaga intervals.icu** stoi tam, gdzie byłaby regeneracja tętna, obciążenie albo pogoda, dla aktywności, której intervals.icu nie obsłużyło.
- **Nowy teren** to udział kwadratów mapy, których dotknąłeś, a których nie miała żadna wcześniejsza aktywność. Zobacz [nowy teren](../../maps-and-charts/advanced/new-ground/).
- **{{label activity.stats.conditions}}** podaje temperaturę z pogody, którą intervals.icu ma dla aktywności, a karta wymienia intervals.icu. Jej szczegóły podają zakres temperatury i temperatury odczuwalnej, zakres wiatru, najsilniejszy poryw i kierunek, z którego wiał wiatr, jako {{label activity.stats.temperatureRange}}, {{label activity.stats.feelsLikeRange}}, {{label activity.stats.windRange}}, {{label activity.stats.strongestGust}} i {{label activity.stats.windFrom}}, odczytane z serii pogodowych, które ma intervals.icu. Wiersz pojawia się tylko dla posiadanej serii. Odczyt z czujnika jest z twojego urządzenia, a karta nazywa go **{{label activity.stats.deviceSensor}}**.

## Gdzie to jest

Na dole pierwszej karty, wykresów albo ćwiczeń podnoszenia, jest jeden wiersz: **{{label activity.places.title}}**. Czyta **{{label activity.places.thisPhone}}** i każdą usługę, która ma aktywność, albo jedną rzecz wartą uwagi, na przykład **{{label activity.places.status.notUploaded}}**.

{{walk activity-places-row}}

Stuknij go, żeby poznać całą historię.

{{walk activity-places-sheet}}

Lista ma jedną linię na miejsce, a każde miejsce twierdzi tylko to, co Veloq widział:

- **{{label activity.places.onThisPhone}}** to twoja biblioteka. Mówi, kiedy oryginalny plik jest zachowany i kiedy Veloq sam nagrał aktywność.
- **intervals.icu** jest sprawdzone w dniu, w którym jego cała lista ostatnio wymieniła aktywność, wysłane w dniu, w którym odczytano wysłanie, albo już go nie ma od dnia, w którym Veloq zauważył, że zniknęła z listy. Kopia pod innym kontem nic nie mówi o teraźniejszości.
- **Garmin** jest odczytany w dniu, w którym Veloq go odczytał. Aktywność, którą intervals.icu dostało z Garmina, mówi, że pochodzi z Garmina, co nie znaczy, że jest w Garminie dzisiaj.
- **{{label activity.places.watch.name}}** to zegarek Garmin na kablu, odczytany w dniu, w którym Veloq go odczytał, albo teraz, dopóki jest podłączony. Zobacz [Zegarek Garmin na kablu](../../sources/garmin-watch-cable/).
- **Health Connect**, **Apple Health** i **{{label activity.places.files}}** mówią, kiedy zostały odczytane.

Pod każdym miejscem jest to, co dało, na przykład mapa, wykresy, okrążenia albo serie. Miejsce, które nic nie dało, nie dostaje zasługi za nic, więc tętno jest wymienione tylko wtedy, gdy zapisano dla niego źródło.

Pod miejscami **{{label activity.places.changes.title}}** wymienia to, co Veloq zauważył jako zmianę, od najnowszej, każdą z dniem i powodem. Wartość, która się ruszyła, pokazuje starą i nową i mówi, czy intervals.icu przysłał nową, Veloq zmierzył ją ponownie, czy połączony plik dał pełniejszy zapis. Źródło, które aktywność opuściła, mówi, dlaczego aktywność została. Kilka zmian jednej wartości w jednym dniu pokazuje się jako jedna linia. Gdy nic nie zapisano, grupa mówi **{{label activity.places.changes.none}}**, co nie jest twierdzeniem, że nic nigdy się nie zmieniło.

Z listy możesz otworzyć aktywność w intervals.icu, wysłać albo ponowić nagranie, które zrobił Veloq, podłączyć Garmina albo rozparować podnoszenie. Każda aktywność, której plik Veloq zachował, także import, może też trafić do intervals.icu i trafić tam ponownie, gdy intervals.icu już jej nie ma. Nic nie jest wysyłane, dopóki nie stukniesz.

Jeśli część aktywności nie dała się odczytać, komunikat mówi którą: ślad czy strumienie.

## Aktywność, której nie możesz otworzyć

Aktywność, która została usunięta, otwiera stronę z jej nazwą, sportem, dniem i dystansem oraz dniem, w którym zniknęła. Mówi dlaczego, gdy wie: zniknęła z intervals.icu, została usunięta w sklepie zdrowia, z którego pochodziła, albo usunąłeś ją w Veloq. Nie ma ponowienia, bo nie ma już czego pobrać.

Jeśli zapisane szczegóły aktywności są uszkodzone i nie została żadna kopia, z której można je odbudować, strona mówi o tym, z dniem, w którym Veloq się dowiedział. Veloq najpierw próbuje swoich kopii, więc zobaczysz to dopiero, gdy się skończą.
