---
title: Wymiana planów z intervals.icu
description: Co Veloq otrzymuje z twojego kalendarza intervals.icu, co możesz tam zmienić, co jest wysyłane, co zostaje w Veloq i co ginie po drodze.
sidebar:
  order: 3
translatedFrom: 3e54ac73ef3ece8f09cdcee047d1671f99b2c592
claims:
  - says: The calendar is read whole, every kind of event, and an event that has gone from intervals.icu stops being drawn ahead and keeps its body.
    proof: modules/veloqrs/rust/veloqrs/src/net/sync/calendar.rs#CALENDAR_DAYS_ON
  - says: Each event kind has one place in Veloq, and the kinds with no editing stay as received.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/calendar.rs
  - says: A received event can be moved, changed or hidden in Veloq only, and the original is kept.
    proof: src/features/plan/lib/standIn.ts#standInChangeCommand
  - says: Nothing is sent to intervals.icu until Keep my plan in step is turned on, and a personal API key holds the permissions already.
    proof: src/features/settings/components/PlanExchangeGroup.tsx
  - says: A send writes the category, the days and start time, the sport, the name, the description with its steps, the time and the distance, and the week flag for a week's note.
    proof: modules/veloqrs/rust/veloqrs/src/net/intervals/connector.rs#CARRIED
  - says: A send names each of the athlete's own entries by an id of its own, so one entry is never made twice.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/plan_links.rs#external_id_of
  - says: An edit made with the switch on sends only the fields that changed, and the rest of the event is left alone.
    proof: modules/veloqrs/rust/veloqrs/src/net/intervals/connector.rs
  - says: Sign-in asks for read permission on activities, wellness, the calendar and settings, and calendar writing and activity writing are asked together, on the switch's own tap.
    proof: src/features/auth/constants.ts
  - says: With the calendar refused the switch stays off, and with activity writing refused entries still go while pairings stay in Veloq.
    proof: src/features/settings/components/PlanExchangeGroup.tsx
  - says: A pairing is sent only when its entry is on intervals.icu and its activity is there.
    proof: modules/veloqrs/rust/veloqrs/src/net/exchange.rs
  - says: Both sides can change an entry, different fields are merged, and when both changed the same field the other side's words are held until you answer.
    proof: modules/veloqrs/rust/veloqrs/src/net/exchange.rs
  - says: A change made only in Veloq, or an entry that is past, paired or locked there, is never overwritten by a pass.
    proof: modules/veloqrs/rust/veloqrs/src/net/exchange.rs
  - says: Deleting a received event on intervals.icu asks first, says it cannot be put back there, and waits out the Undo before it is sent.
    proof: modules/veloqrs/rust/veloqrs/src/net/exchange.rs#UNDO_SECONDS
  - says: More than the brake of events found gone from intervals.icu in one pass are not applied, and one item in the notification panel asks.
    proof: modules/veloqrs/rust/veloqrs/src/net/exchange.rs#BRAKE
  - says: A day takes at most the day limit of entries, and entries past it are refused with the reason.
    proof: modules/veloqrs/rust/veloqrs/src/net/exchange.rs#DAY_LIMIT
  - says: An event gone from intervals.icu that Veloq holds shows No longer on intervals.icu, and its entry stays.
    proof: src/i18n/locales/en-GB.json#goneUndated
  - says: Turning the switch off leaves what was sent there, or removes the events Veloq made, by id alone, and keeps every entry in Veloq.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/plan_links/switch.rs#turn_off_and_remove
  - says: The switch names the account it sends to, so a restore, a new library or another account starts with it off and nothing sent.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/setting_class.rs
  - says: A link a backup carries comes back unconfirmed and unasked, so the first pass after a restore changes no event on intervals.icu.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/plan_links.rs#place
  - says: A pairing you remove in Veloq stays removed in Veloq and is not undone on intervals.icu until the value that unpairs is measured.
    proof: modules/veloqrs/rust/veloqrs/src/net/exchange.rs
  - says: A recording started from a received workout carries that workout's number with its upload whatever the switch says.
    proof: modules/veloqrs/rust/veloqrs/src/net/intervals/endpoints.rs
---

Konto intervals.icu ma kalendarz. Veloq czyta go w całości, trzyma na telefonie i pokazuje obok twojego własnego planu. Wysyłanie twoich własnych wpisów do tego kalendarza to osobny krok, jest wyłączone i nic nie opuszcza telefonu w stronę kalendarza, dopóki go nie włączysz.

## Co jest otrzymywane

Każde wydarzenie z kalendarza jest otrzymywane, każdego rodzaju, i zachowywane w całości. Zwykła synchronizacja czyta w pełni {{fact sync.calendarDaysBack}} dni wstecz i {{fact sync.calendarDaysOn}} dni naprzód. Raz dziennie czyta też spis całego kalendarza, więc wydarzenie z dowolnego roku jest trzymane. Wydarzenie, którego nie ma już w intervals.icu, przestaje być rysowane naprzód, a Veloq zachowuje jego treść. W minionym dniu z aktywnością nadal jest rysowane, oznaczone **{{label activity.places.status.goneUndated}}**.

Otrzymywanie działa tak samo przy włączonym i wyłączonym przełączniku i niczego nie zapisuje w intervals.icu.

## Czym staje się każdy rodzaj

| W intervals.icu | W Veloq | Zmieniane tutaj | Wysyłane z Veloq |
|---|---|---|---|
| Trening | Sesja | Tak | Tak |
| Zawody A, B albo C | Zawody, z literą | Tak, litera też | Tak |
| Notatka | Notatka w jej dniach albo notatka tygodnia | Słowa i dni | Tak |
| Urlop | Czas wolny przez jego dni | Słowa i dni | Tak |
| Choroba, kontuzja | Oznaczone jako choroba albo kontuzja, zablokowane | Nie | Nigdy |
| Cel | Obok zaplanowanego i zrobionego | Nie | Nigdy |
| Początek sezonu, plan | Znacznik i nazwa planu na jego tygodniach | Nie | Nigdy |
| Ustawienia kondycji i progów | Jedna linia w danym dniu | Nie | Nigdy |
| Każdy inny rodzaj | Jego nazwa i dni | Nie | Nigdy |

Rodzaj oznaczony „Nigdy” zostaje taki, jaki przyszedł, i wysyłka go nie zmienia. Wszystko, czego Veloq nie zna, jest zachowane i nie jest pokazywane.

## Co możesz zmienić w otrzymanym wydarzeniu

W otrzymanym wydarzeniu **{{label weekPlan.standInMove}}**, **{{label weekPlan.standInChange}}** i **{{label weekPlan.standInHide}}** zmieniają tylko Veloq. Oryginał jest zachowany, a **{{label weekPlan.standInOriginal}}** go przywraca. Te wybory są trzymane na telefonie i są w twoich kopiach zapasowych.

Przy włączonym przełączniku zmiana otrzymanego wydarzenia może też pójść do intervals.icu. Wysyłane są tylko pola, które zmieniłeś, i tylko tam, gdzie intervals.icu pozwala ci je zmienić:

| Wydarzenie | Przeniesienie | Nazwa | Słowa, kroki, czas | Usunięcie |
|---|---|---|---|---|
| Zrobione przez Veloq | Tak | Tak | Tak | Tak |
| Twoje własne, zrobione w intervals.icu | Tak | Tak | Tak | Najpierw pyta |
| Zrobione przez kogoś innego, niezablokowane | Tak | Najpierw pyta | Najpierw pyta | Najpierw pyta |
| Zablokowane tam | Nie | Nie | Nie | Nie |
| Cele, sezon, plan, ustawienia, choroba albo kontuzja | Nie | Nie | Nie | Nie |

Tam, gdzie wysyłka nie jest dozwolona, zmiana zostaje w Veloq, a arkusz dnia mówi dlaczego, na przykład **{{label planExchange.line.locked}}**.

Usunięcie otrzymanego wydarzenia w intervals.icu najpierw pyta i mówi, że nie da się go tam przywrócić. Usunięcie jest wysyłane {{fact plan.exchangeUndoSeconds}} sekund po stuknięciu, więc do tego czasu Cofnij jest dostępne. Jeśli użyjesz Cofnij już po wysłaniu, wpis wraca do Veloq i idzie do intervals.icu ponownie jako nowe wydarzenie.

## Co zostaje w Veloq

- Wpis, który oznaczysz jako tylko w Veloq.
- Cel oraz czas wolny, który nie ma jeszcze końca.
- Wpis bez dnia.
- Miniony wpis, który nie był zaznaczony, gdy włączano przełącznik.
- Wszystko, co zmieniłeś w Veloq przy wyłączonym przełączniku, dopóki tego nie zaznaczysz albo nie wyślesz z arkusza dnia.
- Zmiana otrzymanego wydarzenia albo para, których intervals.icu nie przyjmuje.

## Włączanie

Przełącznik to **{{label planExchange.switch}}** w grupie **{{label planExchange.group}}** na stronie **{{label planReminder.pageTitle}}** i pojawia się tylko z kontem intervals.icu.

{{walk settings-plan-exchange}}

Włączenie otwiera listę z nagłówkiem **{{label planExchange.listTitle}}**. Trzyma każdy wpis, który nie ma jeszcze wydarzenia w intervals.icu, każdy z polem do zaznaczenia. Minione wpisy, wpisy zmienione przy wyłączonym przełączniku i pary zrobione przed dzisiaj są zwinięte pod rzędem każdy, niezaznaczone. Wpis, który już jest w intervals.icu, jak po przywróceniu, jest łączony ze swoim wydarzeniem i porównywany, a liczy się go w jednej linii.

Dla każdego wpisu wysyłane są dzień, sport, słowa, czas, dystans, kroki i notatka. Widzi je każdy, kto może zobaczyć ten kalendarz w intervals.icu. Na jeden dzień idzie najwyżej {{fact plan.exchangeDayLimit}} wpisów. Te ponad limit są odrzucane, z powodem przy wpisie.

### Dwa uprawnienia

**{{label planExchange.continue}}** otwiera jedną stronę w intervals.icu, która prosi o dwa uprawnienia razem.

| Uprawnienie | Do czego służy | Gdy odmówisz |
|---|---|---|
| Zapis kalendarza | Wysyłanie twoich wpisów i zmian | Przełącznik zostaje wyłączony, z jedną linią mówiącą dlaczego. Nic nie jest wysyłane |
| Zapis aktywności | Wysyłanie par, czyli która aktywność odpowiedziała na który wpis | Wpisy nadal idą. Pary zostają w Veloq, a **{{label planExchange.allow}}** prosi ponownie |

Logowanie prosi tylko o dostęp do odczytu. Osobisty klucz API ma już oba uprawnienia i nie pokazuje żadnej strony. Logowanie nigdy nie prosi o mniej, niż telefon już ma.

## Pary

Para to twoje własne stwierdzenie, że aktywność odpowiedziała na wpis. Jest wysyłana tylko wtedy, gdy wpis jest w intervals.icu i aktywność też tam jest. Para zrobiona przed włączeniem przełącznika albo przywrócona jest wysyłana tylko wtedy, gdy zaznaczyłeś ją na liście. Taka, którą intervals.icu ma już ustawioną inaczej, nigdy nie jest zastępowana. Para, którą usuniesz w Veloq, nie jest usuwana w intervals.icu i zostaje usunięta w Veloq.

## Gdy zmieniają obie strony

- Różne pola są scalane. Zmiana w intervals.icu w polu, którego nie ruszałeś, jest pobierana, a twoje zmienione pola są wysyłane.
- Miniony, sparowany albo zablokowany wpis nigdy nie jest zmieniany przez przebieg synchronizacji. Jego arkusz dnia mówi, że zmienił się w intervals.icu, i oferuje **{{label planExchange.useTheirs}}**.
- Gdy obie strony zmieniły to samo pole, Veloq wysyła twoje i wstrzymuje ich. Arkusz dnia pokazuje oba, a odpowiadasz **{{label planExchange.useTheirs}}** albo **{{label planExchange.keepMine}}**.
- Słowa, których nie da się z powrotem rozdzielić na notatkę i kroki bajt w bajt, nigdy nie są odbudowywane. Są trzymane w całości.
- Tam, gdzie intervals.icu samo wylicza pole, na przykład czas z kroków na czas, Veloq nie wysyła tego pola i go nie pobiera.

## Gdy wydarzenia nie ma już w intervals.icu

Wpis, którego wydarzenie tam usunięto, zachowuje swoje miejsce w Veloq i brzmi **{{label planExchange.line.removedThere}}**. Nie jest wysyłany ponownie, chyba że wybierzesz **{{label planExchange.sendAgain}}**. Gdy w jednym przebiegu znika więcej niż {{fact plan.exchangeBrake}} wydarzeń, przebieg zatrzymuje się dla nich. Nic nie jest stosowane, a jedna pozycja w panelu powiadomień pyta, co dalej. Usunięcie, które zrobiłeś sam, liczy się osobno i nigdy nie jest zatrzymywane.

## Wyłączanie

Wyłączenie przełącznika zatrzymuje każdą wysyłkę. Veloq pyta, co zrobić z tym, co wysłał:

- **Zostaw je tam.** Wydarzenia zostają w intervals.icu. Każde powiązanie czeka bezczynnie, więc ponowne włączenie przełącznika łączy je i porównuje, i niczego nie wysyła dwa razy.
- **Usuń te, które dodał Veloq.** Veloq usuwa te wydarzenia po identyfikatorze i nic więcej, a potem się wyłącza. Wydarzenia zrobione gdzie indziej nigdy nie są ruszane. Linia stanu odlicza, ile zostało do usunięcia. W obu przypadkach każdy wpis zostaje w Veloq.

## Po przywróceniu

Przełącznik jest wyłączony po przywróceniu, w nowej bibliotece i przy innym koncie. Nazywa konto, do którego wysyła, a kopia zapasowa to nie konto. Powiązania wracają niepotwierdzone i bez pytania, więc pierwszy przebieg po przywróceniu niczego nie wysyła i nie zmienia żadnego wydarzenia. Włącz przełącznik ponownie, żeby wybrać, co idzie.

## Co ginie po drodze

| Wpis | W intervals.icu |
|---|---|
| Kroki z celem tętna w uderzeniach na minutę | Procent progowego tętna, gdy jest zapisany, w przeciwnym razie krok idzie bez celu |
| Cel w jednostkach, których intervals.icu nie czyta | Krok idzie bez niego |
| Krok, który czeka na naciśnięcie | Słowa |
| Trening siłowy | Jego serie jako słowa. W Veloq zostają seriami |
| Docelowy czas zawodów | Linia w opisie |
| Czas wpisany obok kroków na czas albo dystans obok kroków na czas | Nie jest wysyłany. intervals.icu wylicza go z kroków |
| Linia notatki, która brzmi jak krok | Wysyłana z punktorem, więc zostaje słowami |

W Veloq nic nie ginie. Wpis zachowuje każde pole, a jego arkusz dnia nazywa to, co nie przeszło.

## Jedyna rzecz wysyłana przy wyłączonym przełączniku

Nagranie rozpoczęte z otrzymanego treningu wysyła razem z przesłaniem numer tego treningu, żeby intervals.icu mogło je sparować. To jedyny zapis, nie potrzebuje nowego uprawnienia i tak samo było w 0.4.1.

[Polityka prywatności](/privacy/) mówi to samo o tym, co opuszcza telefon. O samych wpisach przeczytasz na [ekranie Plan](../../fitness/the-plan-screen/).
