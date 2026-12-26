---
title: "Powiadomienia"
description: "Wiadomości, które Veloq może wysyłać, jak je włączyć i które nie potrzebują niczego od serwera."
sidebar:
  order: 7
translatedFrom: 9a6b15eca663fc088a02ec6a4f9194a01e5c5f56
claims:
  - says: The plan reminder is one notification a day for the next 14 days, none for an empty day.
    proof: src/features/settings/lib/planReminder/planReminder.ts
  - says: Finish on the Android notification of a strength workout stops it and opens its review, as Finish on the workout screen does.
    proof: src/features/recording/lib/endStrengthSession.ts
  - says: Activity notifications need a library with a source that announces a new activity, and a personal API key, files only and the demo have none.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/library/capabilities.rs
  - says: The switch is off until the athlete turns it on, and the first time shows a privacy notice.
    proof: src/i18n/locales/en-GB.json#privacyHint
  - says: Recording, interrupted-recording and rest-over notifications need only the phone's own permission.
    proof: src/features/recording/lib/liveActivity/restAlert.ts
  - says: Personal bests, faster than usual, slower than usual, fitness milestones and strength sessions have their own switches.
    proof: src/i18n/locales/en-GB.json#strengthSession
  - says: Faster and slower than usual compare the activity with the three efforts before it in its direction, none older than a number of days.
    proof: modules/veloqrs/rust/veloqrs/src/stats/trend.rs#TREND_REACH_DAYS
---

Veloq wysyła kilka rodzajów powiadomień. Większość można zostawić wyłączona, a kilka w ogóle niczego od nas nie potrzebuje.

## Włączanie powiadomień o aktywnościach

Otwórz **{{label navigation.settings}}**, potem **{{label notifications.settings.title}}** w sekcji **{{label settings.groupCollects}}**.

{{walk settings-notifications}}

Wybierz **{{label notifications.settings.enable}}**. Przy źródle, które wysyła push, najpierw pojawia się informacja o prywatności, a po niej telefon pyta o własne uprawnienie. Sześć kolejnych przełączników, **{{label notifications.settings.sectionPr}}**, **{{label notifications.settings.fasterThanUsual}}**, **{{label notifications.settings.fitnessMilestone}}**, **{{label notifications.settings.slowerThanUsual}}**, **{{label notifications.settings.newSection}}** i **{{label notifications.settings.strengthSession}}**, wybiera, które odkrycia są warte wiadomości. Rodzaj, który jest wyłączony, wraca do zwykłego wpisu aktywności.

Szybciej i wolniej niż zwykle porównują aktywność z trzema poprzednimi wysiłkami na tej samej trasie albo odcinku, w tym samym kierunku. Wysiłek starszy od aktywności o więcej niż {{fact routes.trendReachDays}} dni nie jest liczony, więc aktywność po długiej przerwie, z mniej niż trzema wysiłkami do porównania, nie wysyła takiej wiadomości.

Powiadomienia potrzebują logowania do intervals.icu przez OAuth albo połączenia z Garminem. Osobisty klucz API, biblioteka tylko z plików i demo ich nie mają, a ekran mówi, które dotyczy ciebie.

## Te, które nie potrzebują przełącznika

Potrzebują tylko własnego uprawnienia telefonu i żaden serwer nie jest w to zaangażowany:

- **Nagrywanie w toku.** Powiadomienie Androida albo Live Activity na iPhonie, gdy nagrywasz. Naciśnij je, żeby wrócić do nagrywania. Na Androidzie aktywność ma Pauzę, Okrążenie i Zakończ, a trening siłowy ma Zakończ, które go zatrzymuje i otwiera przegląd.
- **Nagrywanie przerwane.** Jeśli Android zamknie Veloq w trakcie aktywności, powiadomienie oferuje jej wznowienie.
- **Koniec odpoczynku.** W treningu siłowym, gdy odpoczynek się kończy, z następną serią.
- **Zaplanowane na dziś.** Codzienne przypomnienie o planie, wyłączone, dopóki go nie włączysz przełącznikiem **{{label planReminder.switch}}** na stronie **{{label planReminder.pageTitle}}**. Wymienia sesje i zawody zaplanowane na dany dzień, a w pusty dzień milczy. Telefon trzyma je na najbliższe 14 dni, więc jeśli nie otworzysz Veloq przez 14 dni, ustają, dopóki tego nie zrobisz. Przychodzi pod **{{label planReminder.channelName}}**. Więcej w [planowaniu treningów](../../fitness/planning/).

## Co jest wysyłane, żeby je zrobić

Dla powiadomienia o aktywności token push telefonu, twój identyfikator sportowca i klucz wytworzony przez telefon są przechowywane na naszym serwerze przez ograniczony czas, a push niesie rodzaj zdarzenia i identyfikatory zapieczętowane tym kluczem, nigdy zdanie. Firmy, które go dostarczają, widzą, że jedno wysłano, nie dla kogo ani której aktywności. Zdanie jest budowane na telefonie z twojej własnej biblioteki. Pełny opis to [Powiadomienia i co wysyłają](../advanced/notification-payloads/).
