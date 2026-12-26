---
title: "Powiadomienia i co wysyłają"
description: "Jakie powiadomienia może wysyłać Veloq, które biblioteki mogą je mieć, jak wybierane jest zdanie powiadomienia i co opuszcza telefon, żeby je zrobić."
sidebar:
  order: 4
translatedFrom: b0585f916a2ec30018ccb43de0de7a857e8ac7cd
claims:
  - says: A library that is signed in to intervals.icu with OAuth gets pushes from a server, and a Garmin library has local alerts only, when the phone itself pulls an activity.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/library/capabilities.rs
  - says: A library signed in by a personal API key, a files-only library and the demo have no activity notifications.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/library/capabilities.rs
  - says: An activity the phone pulls itself is announced only when it started recently.
    proof: modules/veloqrs/rust/veloqrs/src/push/pulled.rs#ANNOUNCE_WITHIN
  - says: Each activity alerts once, and a later finding replaces the entry only while it is still in the tray, without a sound.
    proof: modules/veloqrs/rust/veloqrs/src/push/runs.rs#posts_again
  - says: The sentence is built on the phone, and the first of the achievements that holds is used.
    proof: modules/veloqrs/rust/veloqrs/src/notifications.rs#pick_highlight
  - says: A slower or faster finding against usual compares the activity's own time with its usual on that route or section and claims nothing inside a dead band.
    proof: modules/veloqrs/rust/veloqrs/src/stats/trend.rs#gap_to_usual
  - says: The usual counts only efforts within a number of days before the activity, and with fewer than three of them there is no finding.
    proof: modules/veloqrs/rust/veloqrs/src/stats/trend.rs#TREND_REACH_DAYS
  - says: A section counts as found by an activity only when it was cut within a window after the activity arrived.
    proof: modules/veloqrs/rust/veloqrs/src/notifications/pooled.rs#NEW_SECTION_WINDOW_SECS
  - says: The body is cut to a number of characters, and a place name to a smaller number.
    proof: modules/veloqrs/rust/veloqrs/src/notifications.rs#NOTIFICATION_BODY_MAX
  - says: A strength session says which muscles it worked, whatever the two switches say.
    proof: modules/veloqrs/rust/veloqrs/src/notifications.rs
  - says: A fitness step counts only when FTP rises by at least a number of watts over a trailing window, on the first activity of the day it first holds.
    proof: modules/veloqrs/rust/veloqrs/src/notifications/pooled.rs#MIN_FTP_STEP_WATTS
  - says: A second alert for one activity is posted only when it says something new.
    proof: modules/veloqrs/rust/veloqrs/src/push/runs.rs#posts_again
  - says: The server keeps the athlete id, platform and push token for a limited time, and at most a number of devices for each athlete.
    proof: oauth-proxy/src/devices.ts#DEVICE_TOKEN_TTL_SECONDS
  - says: The push carries the event type, the athlete id and the activity id, and nothing else.
    proof: oauth-proxy/src/pushMessages.ts#pushDataFor
  - says: For a phone that registered a push key, the server seals those fields under it, and the phone opens them.
    proof: modules/veloqrs/rust/veloqrs/src/push/sealed.rs#open_sealed
  - says: Once the phone has opened a sealed push, it refuses a plain activity push until it next registers.
    proof: modules/veloqrs/rust/veloqrs/src/push/sealed.rs#read_push
  - says: The phone makes the push key and keeps it in its own secure storage.
    proof: src/shared/app/pushKey.ts#ensurePushKey
  - says: The server remembers an event it has handled, so a repeat is not pushed twice.
    proof: oauth-proxy/src/webhook.ts
  - says: Fitness, wellness, achievement and settings events sync quietly and show nothing.
    proof: oauth-proxy/src/webhook.ts
  - says: On an iPhone a notification extension rewrites the plain push into the sentence.
    proof: push/ios/VeloqPushExtension/NotificationService.swift
  - says: On an iPhone signed out of Veloq the plain line stands and a tap opens the app, not the activity.
    proof: push/ios/VeloqPushExtension/NotificationService.swift#fallback
---

Powiadomienie Veloq jest budowane na telefonie z twojej własnej biblioteki, a serwer, który je dostarcza, nigdy nie widzi, co w nim jest. Ta strona wylicza rodzaje, kto może je mieć, jak wybierane jest zdanie i co jest przesyłane.

## Rodzaje

| Rodzaj                           | Kiedy                             | Potrzebuje przełącznika Veloq | Czy serwer bierze udział                       |
| -------------------------------- | --------------------------------- | ----------------------------- | ---------------------------------------------- |
| Nowa aktywność                   | Przychodzi aktywność              | Tak                           | Z OAuth intervals.icu tak. Z Garminem nie      |
| Nagrywanie w toku                | Nagrywasz                         | Tylko uprawnienie telefonu    | Nie                                            |
| Nagrywanie przerwane             | Android zamknął aplikację w trakcie jazdy | Tylko uprawnienie telefonu | Nie                                     |
| Koniec odpoczynku                | Odpoczynek w treningu siłowym się kończy | Tylko uprawnienie telefonu | Nie                                     |
| Połączona przeglądarka prosi o połączenie | Sparowana przeglądarka budzi telefon | Własny przebieg         | Tak, z nieprzezroczystym identyfikatorem       |

## Które biblioteki mogą mieć powiadomienia o aktywnościach

- **intervals.icu przez OAuth.** Serwer mówi telefonowi, więc telefon może się dowiedzieć, gdy Veloq jest zamknięty.
- **Połączenie z Garminem.** Tylko lokalnie: żaden token nie opuszcza telefonu. Telefon ogłasza aktywność, gdy sam ją pobierze, co robi, gdy aplikacja jest otwarta. Nie odpytuje, gdy jest zamknięta. Aktywność się liczy tylko wtedy, gdy zaczęła się w ciągu ostatnich {{fact recording.pulledRideHours}} godzin, bo pierwsze pobranie sięga miesiące wstecz, a te aktywności to historia, nie wiadomość.
- **intervals.icu przez osobisty klucz API.** Brak. Aplikacja mówi: „{{label notifications.settings.requiresOAuth}}”
- **Tylko pliki.** Brak. „{{label notifications.settings.requiresRideSource}}”
- **Apple Health, Health Connect.** Same nie dają nic. Obok źródła, które może powiadamiać, trening zdrowotny z ostatnich {{fact recording.pulledRideHours}} godzin jest ogłaszany też, gdy odczyta go uruchomienie albo powrót do aplikacji.
- **Demo.** Brak.

## Włączanie

Otwórz **{{label navigation.settings}}**, potem **{{label notifications.settings.title}}** i wybierz **{{label notifications.settings.enable}}**. Przy źródle, które wysyła push, najpierw jest informacja o prywatności, którą akceptujesz przez **{{label notifications.privacy.accept}}**, a potem telefon prosi o własne uprawnienie. Pięć dalszych przełączników, **{{label notifications.settings.sectionPr}}**, **{{label notifications.settings.fasterThanUsual}}**, **{{label notifications.settings.fitnessMilestone}}**, **{{label notifications.settings.slowerThanUsual}}** i **{{label notifications.settings.strengthSession}}**, jest domyślnie włączonych.

## Jak wybierane jest zdanie

Veloq idzie w dół tej listy dla aktywności i używa pierwszej linii, która pasuje. Słowo w podwójnych nawiasach klamrowych oznacza nazwę albo czas, który Veloq wstawia.

1. Rekord na nazwanej trasie: „{{label notifications.activityBody.routePr}}”, z informacją, o ile szybciej, gdy jest znana.
2. Rekord na jednym odcinku: „{{label notifications.activityBody.sectionPr}}”.
3. Rekordy na kilku odcinkach: „{{label notifications.activityBody.sectionPrMany}}”.
4. Rekord na trasie bez nazwy: „{{label notifications.activityBody.routePrUnnamed}}”.
5. Kamień milowy formy.
6. Szybciej niż zwykle na nazwanej trasie: „{{label notifications.activityBody.fasterOnRoute}}”.
7. Szybciej niż zwykle na niektórych jej odcinkach: „{{label notifications.activityBody.sectionSummarySlower}}”.
8. Wolniej niż zwykle na nazwanej trasie, potem na nazwanym odcinku: „{{label notifications.activityBody.slowerOnRoute}}”, „{{label notifications.activityBody.slowerOnSection}}”.
9. Odcinek, który znalazła aktywność: „{{label notifications.activityBody.newSection}}”.
10. W przeciwnym razie zwykłe „{{label notifications.activityRecorded.title}}” nad nazwą aktywności.

Linie od 1 do 4 wymagają włączonego **{{label notifications.settings.sectionPr}}**, linia 6 i licznik szybszych w linii 7 wymagają włączonego **{{label notifications.settings.fasterThanUsual}}**, linia 8 i licznik wolniejszych w linii 7 wymagają włączonego **{{label notifications.settings.slowerThanUsual}}**, a linia 9 wymaga włączonego **{{label notifications.settings.newSection}}**. Linia, której przełącznik jest wyłączony, jest pomijana na rzecz następnej. Linia o mięśniach w sesji siłowej wymaga włączonego **{{label notifications.settings.strengthSession}}**. „Zwykle” na trasie albo odcinku to mediana trzech wysiłków tuż przed aktywnością w jej kierunku, przy czym żaden nie liczy się, jeśli jest starszy od aktywności o więcej niż {{fact routes.trendReachDays}} dni, i z nią porównywany jest czas samej aktywności. Przy mniej niż trzech takich wysiłkach nie ma „zwykle” i nie ma linii o tym: zmiana w granicach {{fact recording.notificationUsualDeadbandPercent}} % zwykłego czasu albo poniżej sekundy niczego nie twierdzi. Linia 7 wymaga co najmniej jednego szybszego odcinka z dwóch lub więcej, więc „0 z 7” nigdy nie zostanie napisane. Gdy jest miejsce, ten sam licznik idzie za każdą inną linią, jak w „{{label notifications.activityBody.sectionPr}} · {{label notifications.activityBody.sectionSummary}}”. Odcinek liczy się jako znaleziony przez aktywność, gdy silnik wyciął go w ciągu {{fact recording.newSectionMinutes}} minut od nadejścia aktywności, a każda inna aktywność na nim nadeszła co najmniej tyle wcześniej. Tytuły to **{{label notifications.activityPr.title}}**, **{{label notifications.activityFaster.title}}** i **{{label notifications.activityRecorded.title}}**. Treść jest ucinana do {{fact recording.notificationBodyMax}} znaków, bo mniej więcej tyle pokazuje ekran blokady Androida, zanim zwinie linię, a nazwa trasy albo odcinka w niej do {{fact recording.notificationPlaceMax}}, albo mniej, gdy treść inaczej by się przelała. Przy wyłączonym dopasowywaniu tras nie ma linii o trasach ani odcinkach.

Sesja siłowa mówi **{{label notifications.activityBody.strengthMuscles}}** niezależnie od tego, co mówią dwa przełączniki.

### Kamienie milowe

- **FTP** się liczy, gdy wzrosło o co najmniej {{fact recording.notificationFtpWatts}} W (wartość domyślna, którą można zmienić) w ciągu ostatnich trzydziestu dni. Jest ogłaszany raz, przy pierwszej aktywności dnia, w którym wzrost po raz pierwszy się utrzymuje, więc druga aktywność tego dnia go nie powtarza.
- **Tempo biegu i pływania** liczą się w dniu, którego odczyt poprawił trend, poza martwym pasmem tabeli trendu. Znowu tylko pierwszy bieg albo pływanie dnia może to nieść.

### Jeden alert na aktywność

Każda aktywność alarmuje raz. Na Androidzie, jeśli Veloq znajdzie coś nowego, na przykład rekord znaleziony po wysłaniu zwykłego wpisu, zmienia wpis, gdy jeszcze jest w twojej szufladzie, bez dźwięku. Identyczny wpis nigdy nie jest wysyłany dwa razy, więc odrzucony wpis nie wraca. Na iPhonie to, co robi odrzucony wpis, gdy pojawi się coś nowego, nie jest jeszcze sprawdzone, więc ta strona niczego tu nie obiecuje.

## Co opuszcza telefon

{{diagram alert-is-posted}}

Dla biblioteki z pushem telefon daje serwerowi **token push, swoją platformę, identyfikator sportowca i klucz push**, losowy klucz, który telefon robi raz i trzyma we własnym bezpiecznym magazynie. Serwer trzyma je przez {{fact recording.deviceTokenDays}} dni, odnawia je raz po upływie połowy tego czasu, gdy aplikacja się otwiera, i trzyma najwyżej {{fact recording.devicesPerAthlete}} urządzeń na sportowca.

Gdy intervals.icu powiadamia serwer o aktywności, serwer wysyła telefonowi nazwę zdarzenia, identyfikator sportowca i identyfikator aktywności, zapieczętowane kluczem push telefonu razem z czasem wysłania, a na iPhonie także z tytułem i treścią zwykłej linii. Wiadomość idzie przez Expo, potem Apple lub Google, a oni widzą, że wiadomość została wysłana, jej czas i rozmiar, ale nie dla kogo jest ani której aktywności dotyczy. Serwer trzyma klucz, więc identyfikatory są ukryte przed firmami, które dostarczają wiadomość, ale nie przed serwerem. Telefon z wersją, która nie wysyłała klucza, dostaje pola niezapieczętowane. Serwer pamięta obsłużone zdarzenie przez kilka minut, więc powtórka nie jest wysyłana dwa razy. **Zdania nigdy nie ma na serwerze.**

Telefon sam otwiera zapieczętowane pola. Wiadomość, która nie otwiera się swoim kluczem, nie jest wykonywana: Android nic dla niej nie wysyła, a iPhone pokazuje zwykłą linię z serwera bez pobierania czegokolwiek i bez aktywności do otwarcia. Gdy telefon raz otworzył zapieczętowany push, push, który przychodzi z niezapieczętowanymi identyfikatorami, jest traktowany tak samo, bo każdy, kto ma token push i identyfikator sportowca, mógłby go wysłać. Trwa to do następnej rejestracji telefonu na serwerze, więc serwer, który stracił klucz, nie zostawia telefonu w ciszy.

- **iPhone.** Serwer wysyła zwykłe „Activity Recorded”, a rozszerzenie powiadomień na telefonie otwiera zapieczętowane pola i przepisuje je na zdanie, co jest możliwe nawet po wymuszonym zamknięciu aplikacji. Jeśli przepisanie się nie uda, zostaje zwykła linia. Telefon zrestartowany i jeszcze nieodblokowany nie może odczytać swojego klucza push, więc pokazuje zwykłą linię. Na telefonie wylogowanym z Veloq zwykła linia jest wysyłana bez aktywności, którą nazywa, więc stuknięcie otwiera aplikację, a nie aktywność, której biblioteka nie ma.
- **Android.** Cichy push budzi proces roboczy, który buduje tekst. Rejestracja zrobiona przez starszą wersję, bez poświadczenia, dostaje zamiast tego widoczny push. Po wymuszonym zatrzymaniu Android nic nie dostarcza, dopóki aplikacja nie zostanie znowu otwarta.
- **Zdarzenia formy, samopoczucia, osiągnięć i ustawień** synchronizują się po cichu i niczego nie pokazują.
- **Wyłączenie powiadomień** usuwa token. Jeśli serwera nie da się osiągnąć, aplikacja o tym mówi, a wpis i tak wygasa po {{fact recording.deviceTokenDays}} dniach.

Telefon prosi też Expo o token push. Veloq nie sprawdził jeszcze strony iPhone'a od początku do końca i iPhone może pokazać dwa wpisy dla jednego wysłania.
