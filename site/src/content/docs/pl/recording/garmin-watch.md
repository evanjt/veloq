---
title: Zegarek Garmin
description: Jak umieścić ekran Veloq na zegarku Garmin, jaki plan trzyma zegarek, jak iść za treningiem krok po kroku i co zamiast tego potrafi iPhone.
sidebar:
  order: 6
translatedFrom: e73e06d6ec76e435dd8fe8d3141559c0c6433a52
claims:
  - says: The Veloq screen is added to each sport's data screens on the watch, once for each sport, and Veloq cannot add it or start an activity there.
    proof: src/features/settings/components/GarminWatchPage.tsx
  - says: The watch holds the open sessions and races of the next days, today the first, up to a most, the dated ones before the ones for any day.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/watch_plan.rs#MOST_ENTRIES
  - says: The watch holds entries only for a window of days from today, today the first.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/watch_plan.rs#WINDOW_DAYS
  - says: The watch lists entries by its own date, so tomorrow's entry becomes today's with no phone near.
    proof: watch/garmin/source/PlanStore.mc#todayText
  - says: The activity menu on the watch lists the plan entries for the open activity's sport, and picking one follows it.
    proof: watch/garmin/source/LiftMenu.mc#plan
  - says: A LAP press moves a followed workout to its next step, and a step with no time or distance waits for it.
    proof: watch/garmin/source/LiftField.mc#onTimerLap
  - says: A followed step runs on the activity's timer, which stops with a pause, and the screen reads Paused.
    proof: watch/garmin/source/WorkoutScreen.mc#head
  - says: The step buzz is the phone's Vibrate at each step setting, sent to the watch with the plan.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/watch_plan.rs#current_settings
  - says: The plan goes to the watch only while the Plan on the watch switch is on, and turning it off makes the watch drop what it held.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/watch_plan.rs#plan_on
  - says: The watch writes the followed entry's handle into the activity, and an activity that names one open entry is joined to it as a recording, and with none or two it is left unpaired.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/plan_pairs.rs#join_named
  - says: An iPhone does not send the plan to the Veloq screen, and with the exchange on intervals.icu can send workouts to a watch it supports.
    proof: src/features/settings/components/PlanSettingsPage.tsx
---

Zegarek Garmin może iść za twoim planem razem z Veloq. Ekran Veloq to pole danych na własnych ekranach aktywności zegarka, więc Garmin nagrywa aktywność tak jak zawsze. Rola Veloq to plan, kroki i odcinki na ekranie. Połączenie wymaga telefonu z Androidem. Jeśli masz iPhone'a, przeskocz do [Na iPhonie](#na-iphonie).

Siłowa strona zegarka, z seriami i odpoczynkiem, jest w [Treningach siłowych](../strength-workouts/). Nie powtarzamy jej tutaj.

## Dodawanie ekranu

Veloq nie może dodać ekranu do zegarka ani zacząć na nim aktywności. Potrafi to tylko zegarek. Zainstaluj pole z Garmin Connect. Zegarek trzyma ekrany danych osobno dla każdej aktywności, więc dodaj ekran Veloq raz dla każdego sportu, w którym go chcesz:

1. Na zegarku otwórz aktywność (Siła, Bieg albo Rower) i jej ustawienia.
2. Wybierz Ekrany danych, potem dodaj ekran.
3. Ustaw jedno z jego pól na pole Veloq.
4. Zacznij aktywność i przewiń do tego ekranu. Pokazuje Veloq, a potem twój plan.

Zrób to dla Siły, potem Biegu, potem Roweru. Nazwy menu trochę różnią się między modelami, więc sprawdź je w instrukcji swojego zegarka. Otwórz **{{label remoteLink.title}}**, potem **{{label garminWatch.title}}**, a sport pokazuje się jako ustawiony, gdy tylko jego ekran się przywita.

{{walk settings-linked-devices}}

## Co trzyma zegarek

Zegarek trzyma otwarte sesje i zawody z najbliższych {{fact recording.watchPlanDays}} dni, wliczając dzisiaj, do {{fact recording.watchPlanEntries}} wpisów. Wpisy z datą idą pierwsze, a wpisy na dowolny dzień na końcu. Notatki i czas wolny nigdy nie trafiają na zegarek.

Zegarek prowadzi własną datę. Bez telefonu w pobliżu jutrzejsze wpisy i tak stają się dzisiejszymi, gdy zmienia się dzień, więc rano lista się zgadza.

Plan trafia na zegarek tylko przy włączonym **{{label garminWatch.watchPlan.switch}}**. Strona pokazuje, co zegarek potwierdził i czy czeka nowsza wersja. Wyłącz przełącznik, a zegarek porzuci to, co trzymał.

## Podążanie za wpisem

Otwórz aktywność na zegarku, potem jej menu, i wybierz **Plan**. Lista trzyma wpisy dla sportu tej aktywności, dzisiejsze najpierw. Wybierz jeden, a ekran idzie za jego krokami.

- Krok na czas biegnie na stoperze aktywności, a krok na dystans na dystansie. Krok bez jednego i drugiego czeka na ciebie.
- LAP przechodzi do następnego kroku. Na kroku, który czeka, LAP go kończy.
- Wstrzymaj aktywność, a zegar kroku staje razem z nią. Ekran pokazuje Wstrzymano.
- Menu pozwala pominąć krok, cofnąć się o jeden albo przestać podążać.

Aktywność nagrywa Garmin. Veloq nie.

## Gdy aktywność wraca

Zegarek wpisuje do aktywności wpis, za którym szedłeś. Gdy aktywność dotrze do Veloq, zostaje połączona z tym wpisem, a wpis pokazuje się jako zrobiony. Jeśli wpisu nie da się znaleźć albo pasują dwa, nic nie zostaje połączone, a aktywność zostaje niesparowana. Przypisz ją do wpisu sam, jak opisują [Zaplanowane treningi](../planned-workouts/).

## Wybór odcinków

**{{label garminWatch.sections.listTitle}}** na stronie **{{label garminWatch.title}}** wylicza odcinki, które trzyma zegarek, każdy z jego najlepszym czasem. Wiersz mówi, kiedy nowszy najlepszy czas czeka na wysłanie na zegarek. Każdy wiersz ma **{{label garminWatch.sections.alwaysInclude}}** i **{{label garminWatch.sections.leaveOut}}**. Odcinek, który zawsze uwzględniasz, jest wysyłany pierwszy. Odcinek, który pomijasz, nie jest wysyłany nigdy. Stuknij wybór jeszcze raz, żeby oddać odcinek Veloq. Twoje wybory są w kopii zapasowej i znikają przy wylogowaniu.

## Ustawienia

Trzy ustawienia są na stronie **{{label garminWatch.title}}** pod **{{label garminWatch.settings.title}}**. Zegarek pokazuje **{{label garminWatch.settings.waiting}}**, dopóki nie potwierdzi każdego.

- **{{label garminWatch.settings.show_sections}}** włącza lub wyłącza odcinki podczas biegów.
- **{{label garminWatch.settings.buzz_finish}}** wibruje zegarkiem na mecie.
- **{{label garminWatch.settings.buzz_rest}}** wibruje zegarkiem, gdy kończy się odpoczynek.

Dwa kolejne ustawienia są gdzie indziej.

- **{{label garminWatch.watchPlan.switch}}** jest na stronie **{{label garminWatch.title}}** i wysyła plan na zegarek.
- **{{label planReminder.vibrateSwitch}}** jest na stronie **{{label planReminder.pageTitle}}**. Brzęczy zegarkiem przy każdym kroku, a telefonem też.

## Aktualność

**{{label garminWatch.watchPlan.updates}}.** Tak to dziś działa: zegarek słyszy telefon, gdy aktywność jest otwarta. Veloq nie obiecuje, że ekran zegarka, który został zamknięty, jest aktualizowany.

## Na iPhonie

Plan nie trafia na ekran Veloq na zegarku, bo ten wymaga telefonu z Androidem. Przy włączonej wymianie intervals.icu może wysyłać treningi na zegarek, który obsługuje. To ustawia się w intervals.icu. Strona **{{label planReminder.pageTitle}}** o tym mówi i trzyma przełącznik wymiany.

{{walk settings-plan-exchange}}
