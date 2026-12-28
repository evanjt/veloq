---
title: Ekran Plan
description: Jeden tydzień twojego planu obok tego, co zrobiłeś, jak go otworzyć i jak dodawać do tygodnia albo kopiować inny.
sidebar:
  order: 10
translatedFrom: adf272af5d9ee40a8b8ca0bcd7ac21199e5db552
claims:
  - says: The Plan screen shows one week, with the planned time, the time done and a target, a note row and a row for each entry.
    proof: src/features/plan/screens/PlanScreen.tsx
  - says: The Week plan card opens the Plan screen on the week it shows.
    proof: src/features/fitness/components/sections/WeekPlanCard.tsx
  - says: The Fitness header menu opens the Plan screen on this week.
    proof: src/features/fitness/components/FitnessHeaderMenu.tsx
  - says: A past entry with no activity paired shows the absent mark under done.
    proof: src/features/plan/lib/planWeek.ts#entryPassed
  - says: A workout from intervals.icu can be moved, changed or hidden in Veloq only, and intervals.icu keeps its own.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/plan_stand_ins.rs
  - says: A changed workout is counted once in the week, and a hidden one not at all.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/week_plan/plan_read.rs#build_weeks
  - says: A recording started from a changed workout carries no intervals.icu event number.
    proof: src/features/fitness/hooks/useWeekPlanActions.ts
  - says: An illness or injury mark cannot be changed or hidden.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/plan_stand_ins.rs#refusal_of
  - says: With the plan kept in step, a change to a workout from intervals.icu sends only the fields changed, and only while each still stands there as it was received.
    proof: modules/veloqrs/rust/veloqrs/src/net/exchange.rs#send_elsewhere
  - says: A change is compared with the event read by id in the same pass, never with a stored copy.
    proof: modules/veloqrs/rust/veloqrs/src/net/sync/plan_exchange/mod.rs#read_unread
  - says: A workout its source locks keeps the change in Veloq, and no request is made.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/plan_links.rs#event_may_change
  - says: A change made while keeping in step was off, or one restored from a backup, is sent only after Send this change.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/plan_links/switch.rs#answer_event
  - says: Steps replaced in Veloq, and words whose description changed there since, stay in Veloq after the rest is sent.
    proof: modules/veloqrs/rust/veloqrs/src/net/sync/plan_exchange/mod.rs#drop_sent
  - says: A tap on a race opens its own sheet, with the days to go counted from the athlete's own today.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/week_plan/race.rs
  - says: A race's finish time is the clock time of the activities that answered it, legs summed, and blank when any leg holds no clock time.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/week_plan/race.rs
  - says: A race's letter reads as words, such as Race B, on the week, the day sheet and Weeks.
    proof: src/features/fitness/lib/weekPlanView.ts#raceLabel
  - says: The day sheet draws one row a step, planned beside done, for an entry whose recording kept a step log.
    proof: src/features/plan/components/BesideTable.tsx
  - says: Workouts and plans lists saved workouts, endurance and strength together, newest used first, and saved plans.
    proof: src/features/plan/screens/PlanLibraryScreen.tsx
  - says: Saving weeks as a plan keeps sessions and notes on a day, and leaves out races, time off, targets, the week's note, pairs, links and series.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/week_plan/plan_use.rs#save_weeks_as_plan
  - says: A saved plan holds its own copy of every workout in it, so changing or deleting a saved workout never changes the plan.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/plan_templates.rs
  - says: Using a plan only adds, leaves out an entry equal to one already there, and writes nothing when a week would be too full.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/week_plan/plan_use.rs#use_plan
  - says: Deleting a saved plan leaves the entries already added from it.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/plan_templates.rs#delete
  - says: Keeping the plan in step lists what will go before it is turned on, folds past and changed entries unticked, and sends the day, sport, words, time, distance, steps and note.
    proof: src/features/settings/components/PlanExchangeOffer.tsx
  - says: Each own entry's day sheet line says where it stands with intervals.icu, and offers Use theirs, Keep mine, Send again or Send this change by state.
    proof: src/features/plan/screens/PlanDaySheet.tsx
---

Plan na tydzień leży na karcie Kondycja jako karta **{{label weekPlan.title}}**. Ekran **{{label plan.title}}** to ten sam tydzień w pełnym rozmiarze, z tym, co zaplanowałeś, obok tego, co zrobiłeś.

## Jak tam trafić

Są dwie drogi:

- **{{label plan.open}}**, na dole karty **{{label weekPlan.title}}**. Otwiera tydzień, który karta pokazuje, więc najpierw przejdź kartą do innego tygodnia, a ekran pójdzie za nią.
- **{{label plan.title}}** w menu u góry karty Kondycja. Otwiera bieżący tydzień.

{{walk fitness-plan}}

## Trzy liczby

U góry ekranu, pod datami tygodnia:

- **{{label plan.planned}}** to zsumowany zaplanowany czas, z liczbą wpisów, które miały czas do dodania (podpis pod liczbą brzmi na przykład „3 z 4 z czasem”). Wpis bez czasu nadal liczy się jako wpis, po prostu nic nie dodaje.
- **{{label plan.done}}** to czas każdej aktywności w tygodniu, **{{label plan.allActivities}}**, zaplanowanej czy nie.
- **{{label plan.target}}** to cel tygodnia. Jeden cel czasowy dla wszystkich sportów pokazuje się jako czas. Każdy inny zestaw celów pokazuje, ile ich jest, a tydzień bez celów pokazuje kreskę.

Kreska w dowolnym miejscu ekranu znaczy, że żadne źródło nie podało tej liczby. Veloq nie wypełnia jej domysłem.

## Notatka tygodnia

**{{label plan.weekNote}}** pokazuje pierwszą notatkę do tygodnia z twojego planu albo kreskę, gdy jej nie ma.

## Dni

Każdy dzień tygodnia ma rząd, a dzień z kilkoma wpisami ma kilka. Wpis pokazuje swój sport, nazwę i dwie kolumny, **{{label plan.columnPlanned}}** i **{{label plan.columnDone}}**. Stuknij jeden, żeby otworzyć jego dzień.

W arkuszu dnia wpis, którego nagranie szło za jego krokami, ma też jeden rząd na krok, zaplanowane obok zrobionego, słowami samego kroku. Krok, do którego nagranie nigdy nie doszło, brzmi **{{label activityDetail.planSteps.notReached}}**. Nic nie jest oceniane, odhaczane ani kolorowane.

Dzień bez planu pokazuje plus. Stuknij go, żeby dodać wpis do tego dnia. Wpisy bez dnia leżą pod **{{label weekPlan.anyDay}}**, na końcu.

Gdy dzień wpisu minął i żadna aktywność nie została z nim sparowana, jego kolumna zrobionego pokazuje kreskę, którą czytnik ekranu odczyta jako **{{label plan.noActivityPaired}}**. Wpis, który jest jeszcze przed tobą, nie pokazuje tam na razie nic.

Otwórz dzień, a każdy wpis dostaje małą tabelę, **{{label weekPlan.planned}}** po lewej i **{{label weekPlan.done}}** po prawej, bez różnicy, procentu ani koloru między nimi. Rzędy to **{{label plan.measureTime}}**, **{{label plan.measureDistance}}** i **{{label metrics.trainingLoad}}**, a potem jeden rząd na ćwiczenie w treningu siłowym, z seriami, które zaplanowałeś, obok serii, które zapisałeś. Liczba, której żadne źródło nie podało, to kreska, nigdy domysł. Wpis bez niczego zaplanowanego traci kolumnę zaplanowanego.

**{{label plan.otherActivities}}** liczy to, co zrobiłeś, a czego żaden wpis nie zgłosił. Stuknij, żeby je otworzyć.

Otwarta sesja z tego tygodnia ma obok **{{label weekPlan.start}}** przycisk **{{label weekPlan.placesRow}}**. Otwiera twoje własne trasy i odcinki, które zaczynają się w promieniu 25 km <!-- figure: FIT_RADIUS_METRES in persistence/nearby_routes.rs -->, najpierw te najlepiej pasujące do sesji, najwyżej dziesięć. Każdy wiersz to jedna linia: nazwa, długość, jak daleko i dlaczego pasuje, z planowaną wartością obok wartości miejsca. **{{label weekPlan.placesAll}}**, **{{label weekPlan.placesFlat}}** i **{{label weekPlan.placesClimbs}}** zawężają listę do odcinków tego rodzaju. Otwarcie arkusza nigdy nie pyta o twoją lokalizację. Używa pozycji, którą telefon już ma, a jeśli jej nie ma, rozgląda się tam, gdzie zwykle zaczynasz, i mówi, którą wybrał. **{{label weekPlan.placesNearMe}}** pojawia się, gdy nie użyto żadnej pozycji, i tylko to stuknięcie może o nią zapytać. **{{label weekPlan.startHere}}** w wierszu trasy otwiera Nagrywanie tej sesji z trasą już prowadzoną, a lista tras w Nagrywaniu otwiera się wtedy z **{{label recording.routeOverlay.fitsPlan}}**. Wiersz odcinka nie ma takiego przycisku, bo odcinka nie prowadzi się na telefonie.

We wtorek zdecydowałeś, gdzie pojedziesz sobotnie podjazdy? **{{label weekPlan.placeChoose}}** w wierszu zostawia tę trasę lub ten odcinek przy sesji, a arkusz dnia pokazuje wtedy jego nazwę tam, gdzie było **{{label weekPlan.placesRow}}**. **{{label weekPlan.start}}** przy sesji z wybraną trasą otwiera Nagrywanie z tą trasą już prowadzoną. Wybrany wiersz brzmi **{{label weekPlan.placeClear}}** i zdejmuje wybór. Każda zmiana ma Cofnij. Wybór jest częścią twojego planu, więc trafia do każdej kopii i wraca z przywróceniem. Odcinek wycofany później albo trasa przegrupowana po prostu przestają się pokazywać i wracają, jeśli wykrywanie je przywróci.

## Zawody

Zawody niosą swoją literę słowami: **{{label weekPlan.raceNoLetter}}**, potem A, B albo C, w tygodniu, w swoim dniu i w Tygodniach. Zawody bez litery mówią po prostu **{{label weekPlan.raceNoLetter}}**.

Stuknij zawody, żeby otworzyć ich własny arkusz zamiast ich dnia. Odlicza do linii startu od twojego własnego dzisiaj: liczba dni przed tobą, **{{label plan.race.today}}** w ich dniu i **{{label plan.race.past}}**, gdy minęły. Pod tym są **{{label plan.race.date}}**, **{{label plan.race.startTime}}**, **{{label plan.race.distance}}**, **{{label plan.race.priority}}**, **{{label plan.race.goal}}** i **{{label plan.race.finish}}**, każde trzyma miejsce kreską, dopóki nie ma co pokazać, oraz twoja notatka, jeśli ją napisałeś.

**{{label plan.race.finish}}** to czas zegarowy aktywności sparowanych z zawodami, razem z postojami. Zawody zrobione w częściach, powiedzmy pływanie, etap rowerowy i bieg, sumują swoje etapy i wymieniają każdy pod **{{label plan.race.legs}}**. Jeśli któryś etap nie ma czasu zegarowego, czas na mecie zostaje pusty zamiast zgadywany.

Z arkusza:

- **{{label weekPlan.start}}** zaczyna ich nagrywanie, dla zawodów z tego tygodnia, z którymi nic jeszcze nie jest sparowane.
- **{{label weekPlan.chooseActivity}}** paruje z nimi aktywność, którą już zrobiłeś.
- **{{label weekPlan.edit}}** otwiera twoje własne zawody w edytorze. Zawody ze źródła zmieniają się tylko tam.
- **{{label plan.race.weeksBefore}}** otwiera Tygodnie z tygodniem zawodów na dole, więc przygotowania są nad nim.

Najbliższe zawody otwierają też listę Tygodni. Stuknij je, żeby otworzyć ten sam arkusz.

## Przenoszenie i kopiowanie wpisu

Przytrzymaj własny wpis, żeby otworzyć jego menu: **{{label weekPlan.tomorrow}}**, **{{label weekPlan.nextWeek}}**, **{{label weekPlan.pickDay}}**, **{{label weekPlan.copyTitle}}** i **{{label weekPlan.remove}}**. Czytnik ekranu wymienia te same wybory jako czynności na rzędzie. Wpis, który przyszedł ze źródła, nie ma menu. Trening z intervals.icu można nadal zmienić samym w Veloq z jego dnia, jak mówi następna sekcja.

**{{label weekPlan.pickDay}}** i **{{label weekPlan.copyTitle}}** otwierają arkusz z tygodniem do przeglądania i jego dniami. Arkusz mówi, co wyląduje w dniu, ile kopii jest nowych, a ile już pasuje do wpisu tam, zanim potwierdzisz. Przeniesienie albo kopia, które przepełniłyby tydzień, są odrzucane w całości.

## Treningi z intervals.icu

Trening, który twój trener albo plan treningowy wpisał w intervals.icu, należy do intervals.icu, więc Veloq nie zmienia go tam. Otwórz jego dzień, a nadal możesz nagiąć go do tygodnia, jaki naprawdę masz, tylko w Veloq:

- **{{label weekPlan.standInMove}}** przenosi go na inny dzień. Czwartkowe interwały mogą stać się sobotnimi.
- **{{label weekPlan.standInChange}}** zmienia jego nazwę, czas, godzinę startu albo opis.
- **{{label weekPlan.standInHide}}** zdejmuje go z tygodnia.

Pod treningiem linia mówi, co się stało, na przykład „Zmieniono w Veloq. intervals.icu nadal ma wtorek.” **{{label weekPlan.standInOriginal}}** cofa twoją zmianę i pokazuje trening tak, jak ma go intervals.icu. Każda z tych czynności ma własne Cofnij, a ukryty trening wraca razem z nim.

Zmieniony trening liczy się raz w liczbach tygodnia, w dniu, na który go położyłeś. Ukryty nie liczy się w żadnej z nich. Twoja zmiana jest trzymana w Veloq i w jego kopii zapasowej. Dopóki twój plan nie jest utrzymywany w zgodzie z intervals.icu, nigdy tam nie trafia. Opis, który widzisz, to opis trenera z twoją poprawką na wierzchu, nigdy skrócona kopia.

### Gdy twój plan jest utrzymywany w zgodzie

Gdy **{{label planExchange.switch}}** jest włączony, na stronie Plan treningowy, przyciski brzmią **{{label weekPlan.exchangeMove}}** i **{{label weekPlan.exchangeChange}}**, a zmiana idzie do intervals.icu, a jednocześnie od razu widać ją tutaj. Ukrywanie zostaje w Veloq.

Przy włączonym przełączniku dzień otrzymanego treningu oferuje też **{{label planExchange.deleteAction}}**. Pyta najpierw, pod **{{label planExchange.deleteTitle}}**, bo intervals.icu nie potrafi przywrócić usuniętego treningu, a ktoś inny może go tam oglądać. **{{label planExchange.deleteConfirm}}** ukrywa trening tutaj od razu i pokazuje Cofnij na kilka sekund. Cofnij w tym czasie, a nic nie zostanie wysłane. Gdy czas minie, Veloq usuwa trening w intervals.icu, a tutaj zostaje ukryty na stałe. **{{label common.cancel}}** nic nie zapisuje.

Jeśli intervals.icu odmówi, trening zostaje w twoim kalendarzu, znów jest tu rysowany, a panel powiadomień o tym mówi. Trening, którego tam już nie było, po prostu znika.

Usunięcie, które jeszcze jest do wykonania, nie trafia do kopii zapasowej.

Veloq czyta wydarzenie jeszcze raz tuż przed wysłaniem i wysyła tylko pola, które zmieniłeś. Przeniesienie wysyła nowy początek i koniec razem, o tę samą liczbę dni. Zmiana nazwy wysyła nazwę. Tagi, kolor, załączniki i reszta opisu trenera zostają, jak były. Gdy intervals.icu odpowie twoją zmianą, trening pokazuje się tak, jak ma go intervals.icu.

Jeśli ktoś zmienił to samo pole w intervals.icu od czasu twojej zmiany, nic nie jest wysyłane. Linia pod treningiem mówi, że zmieniło się po obu stronach, a ty wybierasz **{{label planExchange.useTheirs}}** albo **{{label planExchange.keepMine}}**. Trening, który zrobił ktoś inny, pyta, zanim jego nazwa albo opis zmienią się tam, bo tamta osoba też je widzi.

Niektóre rzeczy zostają w Veloq i linia o tym mówi:

- Trening, który jego źródło blokuje. Przyciski zachowują swoje nazwy „tylko w Veloq”.
- Edycja opisu, gdy opis zmienił się od tamtej pory w intervals.icu. Twoje pozostałe zmiany nadal idą.
- Kroki, które zastąpiłeś, bo w intervals.icu kroki żyją wewnątrz opisu.
- Zmiana, którą intervals.icu odrzuca. Nie jest ponawiana, dopóki o to nie poprosisz.

Zmiana, którą zrobiłeś, gdy utrzymywanie w zgodzie było wyłączone, albo taka, która wróciła z przywróceniem, nie jest wysyłana sama. Jej dzień oferuje **{{label planExchange.sendChange}}**.

Jeśli intervals.icu zmieni trening później, linia pod nim o tym mówi. Nagranie rozpoczęte ze zmienionego treningu nie jest powiązane z wydarzeniem intervals.icu, bo to, co zrobiłeś, nie jest już tym, co zaplanował.

Znaczniki choroby i kontuzji są pokazywane tak, jak przyszły, i nie można ich zmienić ani ukryć.

## Gdy twój wpis i otrzymany to ta sama sesja

Zaplanowałeś trening sam, a twój trener wpisał ten sam trening w intervals.icu. Otwórz dzień swojego wpisu, a **{{label weekPlan.sameAsPick}}** wymienia otrzymane sesje tygodnia. Wybierz jedną, a obie rysują się jako jedna: twój wpis, z linią „To samo co nazwa sesji w intervals.icu” pod spodem, biorący aktywność, która odpowiedziała na któryś z nich. Nic nie jest wysyłane do intervals.icu i żaden tekst się nie przenosi.

**{{label weekPlan.notTheSame}}** cofa to słowo i oba wpisy znów rysują się osobno. Każdy ma własne Cofnij. To słowo jest trzymane w Veloq i w jego kopii zapasowej. Znaczniki choroby i kontuzji nigdy nie są oferowane.

## Powtarzanie sesji

Pod **{{label weekPlan.more}}** w arkuszu wpisu **{{label weekPlan.repeats}}** zamienia sesję w serię. Wybierz **{{label weekPlan.repeatEveryWeek}}** albo **{{label weekPlan.repeatEverySecond}}**, zaznacz dodatkowe dni tygodnia i ustaw liczbę tygodni. Arkusz podaje, ile wpisów doda i datę ostatniego, a powtórzenie, które przepełniłoby tydzień, jest odrzucane w całości.

Każdy wpis w serii jest własny, z własnym treningiem, więc zmiana jednego nigdy nie zmienia reszty, chyba że o to poprosisz. Na wpisie serii **{{label weekPlan.scopeOne}}** jest domyślne dla edycji, przeniesienia i usunięcia. **{{label weekPlan.scopeLater}}** sięga wpisu i każdego późniejszego, i najpierw mówi, ile się zmieni. Wcześniejsze wpisy zostają, jak były.

## Kopiowanie tygodnia

**{{label weekPlan.copy}}** bierze linie wcześniejszego tygodnia, to, co w nim naprawdę zrobiłeś, albo sesje i notatki z datą, które intervals.icu na niego zaplanował, i dodaje je do tygodnia na ekranie. Przejdź tygodniem u góry arkusza, żeby dodać je do innego tygodnia, co kopiuje sesje i notatki z datą całego tygodnia źródłowego. Zaplanowana sesja kopiuje się tak, jak ją tu widzisz, razem ze zmianą albo ukryciem w Veloq, ze sportem, nazwą, czasem, dystansem i dniem. Jej kroki nie są kopiowane. Bez konta intervals.icu ten wybór nie jest oferowany.

## Przenoszenie tygodnia

**{{label weekPlan.moveWeekTitle}}**, w menu u góry, przenosi wszystko, co napisałeś w tygodniu na ekranie, do tygodnia, do którego przejdziesz, ale nie wpisy, na które aktywność już odpowiedziała.

## Utrzymywanie planu w zgodzie z intervals.icu

Z kontem intervals.icu strona **{{label planReminder.pageTitle}}** w Ustawieniach ma grupę **{{label planExchange.group}}** z jednym przełącznikiem, **{{label planExchange.switch}}**. Jest wyłączony, dopóki go nie włączysz, a twoje własne wpisy zostają w Veloq, gdy jest wyłączony.

{{walk settings-plan-exchange}}

Włączenie otwiera listę, zanim cokolwiek zostanie wysłane, z nagłówkiem **{{label planExchange.listTitle}}**. Liczy wpisy, które pójdą, a **{{label planExchange.all}}** zaznacza albo czyści nadchodzące. Każdy wpis ma własne pole. Dwa rodzaje leżą zwinięte pod jednym rzędem każdy, a **{{label planExchange.show}}** je otwiera, a **{{label planExchange.fold}}** zamyka z powrotem:

- Wpisy z przeszłości, które zaczynają niezaznaczone.
- Wpisy, które zmieniły się, gdy przełącznik był wyłączony, które zaczynają niezaznaczone.

Jeśli masz sparowane aktywności sprzed dzisiaj, jeden dodatkowy rząd mówi, ile ich jest, a jego pole decyduje, czy te pary też pójdą. **{{label planExchange.continue}}** włącza przełącznik z tym, co zaznaczone, a **{{label planExchange.notNow}}** zostawia go wyłączonego.

Wysyłane są dzień, sport, słowa, czas, dystans, kroki i notatka każdego wpisu. Widzi je każdy, kto może zobaczyć ten kalendarz w intervals.icu. Cele, czas wolny i wpisy bez dnia nigdy nie są wysyłane. Sesja, która już jest w intervals.icu, nie jest wysyłana dwa razy.

Potrzebuje dwóch uprawnień w intervals.icu, o które prosi się razem na jednej stronie: zapisu kalendarza i zapisu aktywności. Bez zapisu kalendarza przełącznik zostaje wyłączony, strona o tym mówi i nic nie jest wysyłane. Bez zapisu aktywności twoje wpisy nadal idą, ale pary zostają w Veloq, a **{{label planExchange.allow}}** prosi o to uprawnienie jeszcze raz. Osobisty klucz API ma już oba.

Pod przełącznikiem jedna linia mówi, jak to stoi: kiedy ostatnio wysłano, ile wpisów czeka albo ile jest już w intervals.icu, gdy przełącznik jest wyłączony. Wyłączenie przełącznika zatrzymuje wysyłanie i zostawia wszystko, co już jest w intervals.icu, jak jest.

### Każdy wpis w arkuszu dnia

Otwórz dzień, a każdy z twoich własnych wpisów ma linię mówiącą, jak stoi:

- **{{label planExchange.line.onIntervals}}**: wysłany i taki sam po obu stronach.
- **{{label planExchange.line.waiting}}**: jeszcze niewysłany.
- **{{label planExchange.line.changedHere}}**: zmieniony w Veloq od wysłania. **{{label planExchange.sendChange}}** go wysyła.
- **{{label planExchange.line.changedOnBothBare}}**: zmieniony po obu stronach, z pokazaną wersją drugiej strony. **{{label planExchange.useTheirs}}** bierze wersję z intervals.icu, a **{{label planExchange.keepMine}}** zachowuje twoją i ją wysyła.
- **{{label planExchange.line.removedThere}}**: zdjęty z intervals.icu. Wpis zostaje w Veloq, a **{{label planExchange.sendAgain}}** kładzie go tam z powrotem.
- **{{label planExchange.line.refusedBare}}**: intervals.icu go odrzuciło, z powodem, jeśli go podało. **{{label planExchange.sendChange}}** próbuje jeszcze raz.
- **{{label planExchange.line.stays}}**: niewysłany, bo nie był zaznaczony, z powodem, jeśli jest: wpis z przeszłości, wpis bez dnia, cel, trwający czas wolny albo wpis, który jest tylko w Veloq.

Nic tu nie jest wysyłane na domysł. Wpis idzie dopiero po tym, jak włączyłeś przełącznik i go zaznaczyłeś, albo stworzyłeś go później.

## Układanie tygodnia

**{{label plan.arrange.menu}}**, w menu u góry, zamienia każdy z twoich własnych wpisów w rząd, który możesz tasować. Przeciągnij jego uchwyt na inny dzień, trzymając go blisko góry albo dołu ekranu, żeby tam przewijać, albo stukaj strzałki w górę i w dół, żeby przesuwać go o dzień. Przy dużych rozmiarach tekstu uchwyt znika, a strzałki zostają. Wpisy z kalendarza źródła nie przesuwają się tutaj.

**{{label plan.arrange.title}}** zajmuje miejsce paska. Nic nie jest zapisywane aż do **{{label common.done}}**, które wysyła cały tydzień jako jedną zmianę z jednym Cofnij. **{{label common.cancel}}** i Wstecz opuszczają tryb, a gdy coś przesunąłeś, najpierw pytają. Jeśli wpis zmienił się albo zniknął, gdy układałeś, nic się nie przesuwa, a komunikat go wskazuje.

## Przypisywanie minionych tygodni

**{{label weekPlan.assignTitle}}** w menu u góry ekranu otwiera każdą minioną sesję i zawody, na które żadna aktywność nie odpowiada, po cztery tygodnie naraz. **{{label weekPlan.assignLoadMore}}** sięga dalej wstecz.

Gdzie dokładnie jedna aktywność tego samego sportu została zrobiona w tym dniu i nie ma w nim innego otwartego wpisu tego sportu, rząd ją nazywa. Każde pole zaczyna puste i nic nie jest przypisywane, dopóki go nie zaznaczysz i nie naciśniesz **{{label weekPlan.assignButton}}**. **{{label weekPlan.assignSelectAll}}** zaznacza propozycje i zostawia resztę. Rząd z kilkoma aktywnościami do wyboru mówi **{{label weekPlan.assignChoose}}** i otwiera listę. Wpis bez niczego w pobliżu jest pomijany.

Cała partia to jedna zmiana z jednym Cofnij. Jeśli jakiś wpis albo aktywność dostały odpowiedź, gdy strona była otwarta, nic nie jest przypisywane, a strona mówi, które.

## Pasek

Na dole ekranu, który stoi w miejscu, gdy tydzień się zmienia:

- **{{label weekPlan.previousWeek}}** i **{{label weekPlan.nextWeek}}** przesuwają o tydzień.
- **{{label weekPlan.thisWeek}}** wraca do bieżącego tygodnia. Jest przyciemniony, gdy już tam jesteś.
- **{{label weekPlan.add}}** zaczyna nowy wpis.

Po zmianie menu u góry oferuje jej Cofnij, które ją przywraca.

## Zapisane treningi i plany

**{{label planLibrary.title}}**, w menu u góry, trzyma to, co planujesz użyć jeszcze raz. Ma dwie listy.

**{{label planLibrary.workouts}}** zawiera każdy zapisany trening, wytrzymałościowy i siłowy razem, ten, którego użyłeś ostatnio, na górze. Stuknij jeden, żeby otworzyć jego kreator. Przytrzymaj, żeby zmienić nazwę, zduplikować albo usunąć. Zmiana zapisanego treningu nigdy nie przepisuje tygodnia: każdy wpis ma własną kopię. Gdy nadchodzące wpisy nadal trzymają stary, Veloq proponuje ich aktualizację i zostawia w spokoju wpisy z przeszłości i te, na które już odpowiedziano.

**{{label planLibrary.addFromFile}}**, pod treningami, czyta jeden plik treningu FIT, ZWO, MRC albo ERG i pokazuje go, zanim cokolwiek zostanie zapisane: pasek kroków, liczbę kroków, sport i wszystko, co plik mówił, a czego trening z kroków nie może pomieścić, jak komunikaty na ekranie. Plik, który nie podaje sportu, prosi o wybór biegu, jazdy albo pływania. Cele w pliku ZWO albo MRC zostają procentem twojego FTP, a w pliku ERG albo w pliku FIT w watach zostają watami. **{{label planLibrary.addToDay}}** kładzie go na wybrany dzień, a **{{label weekPlan.saveForReuse}}** zachowuje go w twoich zapisanych treningach bez dnia. Każde to jedna zmiana z własnym Cofnij. Nagrana aktywność trafia do **{{label planLibrary.fileOpenImport}}**, a plik siłowy do importu siły. Plik większy niż 512 KB albo z większą liczbą kroków, niż mieści trening, jest odrzucany z podaniem powodu.

**{{label planLibrary.plans}}** zawiera twoje zapisane plany. Żeby jeden stworzyć, stuknij **{{label plan.weeks.select}}** w Tygodniach, zaznacz tygodnie i stuknij **{{label planLibrary.saveAsPlan}}**. Plan bierze to, co bierze kopiowanie tygodnia: sesje i notatki z dniem. Zawody, czas wolny, cele, notatka tygodnia, sparowane aktywności, powiązania i powtórzenia są pomijane. Każdy trening wchodzi w całości, więc plan zostaje taki, jak go zapisałeś, cokolwiek stanie się z treningiem później.

Zapisany plan otwiera się jako jego tygodnie, „Tydzień 2 z 8”, bez dat. Edytuj wpis tym samym arkuszem co każdy inny wpis. To zmienia sam plan, nigdy twój kalendarz.

**{{label planLibrary.beginPlan}}** pyta o jedną rzecz: zacząć w poniedziałek czy skończyć na zawodach, które już są w twoim planie, więc ośmiotygodniowe przygotowanie do półmaratonu kończy się w tygodniu zawodów. Wymienia każdy tydzień, który wypełnia, co dodaje i co już tam jest. Tylko dodaje. Wpis równy takiemu, który już jest w tygodniu, jest pomijany, a jeśli tydzień byłby zbyt pełny, nic nie jest zapisywane i tydzień jest wskazany. Cały plan cofa się jednym Cofnij.

Usunięcie zapisanego planu zostawia wpisy już z niego dodane. Veloq nie dostarcza własnych planów.
