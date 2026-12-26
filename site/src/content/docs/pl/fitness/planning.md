---
title: Planowanie treningów
description: Zaplanuj ten tydzień albo dowolny inny, spójrz wstecz, przypisz to, co zrobiłeś, do tego, co zaplanowałeś, i dostawaj przypomnienie każdego ranka. Konto intervals.icu nie jest potrzebne.
sidebar:
  order: 9
translatedFrom: a6933bf07798a3b2c83b864a2aba8d9557f4d472
claims:
  - says: The plan is kept on the phone, held in every backup and needs no intervals.icu account.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/week_plan/plan_read.rs#build_weeks
  - says: Weeks lists the weeks of the plan, earlier and later, and a week opens from it.
    proof: src/features/plan/screens/PlanWeeksView.tsx
  - says: A race has its own sheet, and Weeks can show the weeks before it.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/week_plan/race.rs
  - says: Assigning past weeks lists past sessions and races that no activity answers, and assigns only what the athlete ticks.
    proof: src/features/plan/screens/PlanAssignScreen.tsx
  - says: An activity's page can add the activity to an entry, change its entry, or start a new entry from it.
    proof: src/features/fitness/lib/activityPlan.ts
  - says: Saving weeks as a plan and using a plan only add, and never change a week already written.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/week_plan/plan_use.rs#use_plan
  - says: The Share the plan sheet writes a calendar file or a spreadsheet for the days chosen.
    proof: src/features/plan/screens/PlanShareSheet.tsx
  - says: A workout file is read and shown before anything is added to the plan.
    proof: src/features/plan/lib/workoutFile.ts
  - says: The daily reminder holds one notification a day for each of the next 14 days, none for a day with nothing planned.
    proof: src/features/settings/lib/planReminder/planReminder.ts
  - says: The Plan widget keeps the coming week on the phone and picks today by the phone's date.
    proof: modules/veloqrs/rust/veloqrs/src/widget_snapshot/plan.rs#shown
---

Plan w Veloq jest twój. Napisz go na telefonie, zmień, gdy tydzień się rozjedzie, i postaw to, co zrobiłeś, obok tego, co zamierzałeś zrobić. Wszystko działa bez konta intervals.icu. Jeśli je masz, plan można też utrzymywać z nim w zgodzie, ale to wybór na później, opisany na końcu.

## Twój pierwszy tydzień

Otwórz kartę Kondycja i przejdź na stronę Kalendarz. Karta **{{label weekPlan.title}}** to tydzień. Stuknij **{{label weekPlan.add}}** przy dniu, powiedzmy wtorku, i wpisz, co planujesz, na przykład „Spokojny bieg, 45 minut”. To wystarczy. Sport, czas i reszta czekają pod **{{label weekPlan.more}}**, gdy będziesz ich chciał.

{{walk fitness-plan}}

Ekran **{{label plan.title}}** to ten sam tydzień w pełnym rozmiarze. Dwie drogi do niego, trzy liczby u góry i znaczenie każdego rzędu opisuje [ekran Plan](../the-plan-screen/).

## Zwykły tydzień

Większość tygodni to poprzedni tydzień ze zmianami. **{{label weekPlan.copy}}** przynosi linie wcześniejszego tygodnia albo to, co w nim naprawdę zrobiłeś. Przytrzymaj wpis, żeby przenieść go na jutro, na następny tydzień albo na dowolny dzień. Pod **{{label weekPlan.more}}** opcja **{{label weekPlan.repeats}}** zamienia bieg albo pływanie w serię, która powtarza się co tydzień albo co drugi tydzień.

Czas wolny ma własny rodzaj wpisu, z pierwszym i ostatnim dniem albo bez ostatniego dnia, dopóki trwa. Tydzień może też trzymać notatkę i cele dla czasu, dystansu albo obciążenia. Cel to liczba, którą sam wpisałeś. Veloq niczego dla niego nie wylicza i niczego nie uzupełnia.

## Wstecz i naprzód

Otwiera się każdy tydzień, miniony czy przyszły, bez limitu lat. Przechodź przyciskami **{{label weekPlan.previousWeek}}** i **{{label weekPlan.nextWeek}}** albo otwórz **{{label plan.weeks.switchWeeks}}**, żeby zobaczyć tygodnie jako listę. Tydzień z zeszłego miesiąca albo sprzed lat otwiera się równie tanio jak ten.

W Tygodniach **{{label plan.weeks.select}}** pozwala zaznaczyć tygodnie, a potem wybrać **{{label plan.weeks.copy}}**, **{{label plan.weeks.move}}** albo zachować je jako plan.

## Zawody i tygodnie przed nimi

**{{label weekPlan.addRace}}** kładzie zawody na dzień, z literą mówiącą, jak bardzo są ważne. Stuknij je, a otworzy się ich własny arkusz, który odlicza dni. **{{label plan.race.weeksBefore}}** otwiera Tygodnie z zawodami na dole, więc przygotowania są nad nimi.

## Zapisane treningi i plany

**{{label planLibrary.title}}**, w menu u góry ekranu Plan, trzyma treningi, których używasz ponownie, takie jak zestaw pływacki albo dzień nóg, oraz plany. Plan to ciąg tygodni bez dat. **{{label planLibrary.beginPlan}}** zaczyna go w poniedziałek albo kończy na zawodach, które już są w twoim planie, więc ośmiotygodniowe przygotowania kończą się w tygodniu zawodów. Użycie planu tylko dodaje. Nigdy nie zmienia tygodnia, który już napisałeś.

**{{label planLibrary.addFromFile}}** czyta plik treningu FIT, ZWO, MRC albo ERG i pokazuje go, zanim cokolwiek zostanie zapisane.

## Wysyłanie planu w świat

**{{label plan.share.title}}**, w menu u góry, zapisuje wybrane dni jako plik kalendarza albo arkusz kalkulacyjny. Wpisy bez dnia trafiają tylko do arkusza.

## Przypisywanie tego, co zrobiłeś

Veloq nigdy sam nie wybiera aktywności dla wpisu. Wpis dostaje odpowiedź od aktywności tylko wtedy, gdy tak powiesz, albo gdy nagrywanie zacząłeś z tego wpisu. Nic nie jest dopasowywane samym dniem ani sportem.

Możesz to powiedzieć w czterech miejscach:

- Z wpisu: otwórz jego dzień i wybierz **{{label weekPlan.chooseActivity}}**.
- Z aktywności: jej menu ma **{{label weekPlan.planRow}}**, gdzie dodasz ją do wpisu, zmienisz jej wpis albo zaczniesz z niej nowy wpis.
- Po nagraniu: przegląd ma rząd **{{label recording.plan.row}}**.
- Wiele naraz: **{{label weekPlan.assignTitle}}**, w menu u góry ekranu Plan, wymienia minione sesje i zawody, na które nic nie odpowiada. Gdy tego dnia była jedna aktywność tego samego sportu, rząd ją nazywa, ale każde pole zaczyna puste. Zaznacz, co się zgadza, i naciśnij **{{label weekPlan.assignButton}}**. Cała paczka to jedna zmiana z jednym Cofnij.

Miniony wpis, na który nic nie odpowiada, pokazuje kreskę pod zrobionym. Nigdy nie jest nazywany opuszczonym.

## Poranne przypomnienie

Na stronie **{{label planReminder.pageTitle}}** w Ustawieniach **{{label planReminder.switch}}** jest wyłączone, dopóki go nie włączysz. Po włączeniu wymienia sesje i zawody zaplanowane na dany dzień. Dzień bez planu nie dostaje przypomnienia.

Telefon trzyma przypomnienia na najbliższe 14 dni. Jeśli nie otworzysz Veloq przez 14 dni, ustają, dopóki znów go nie otworzysz. Strona mówi o tym pod przełącznikiem. Przypomnienia mają jeden kanał, **{{label planReminder.channelName}}**, więc jego dźwięk i ustawienie ekranu blokady zmieniasz sam we własnych ustawieniach telefonu.

{{walk settings-plan-exchange}}

## Na ekranie głównym

Widżet Plan pokazuje dzisiaj, a w średnim rozmiarze także dwa następne dni. Stuknij rząd, a Plan otworzy się na tym dniu. Jak go ustawić, mówią [widżety i skróty](../../recording/widgets-and-shortcuts/).

## Z intervals.icu

Z kontem intervals.icu treningi z twojego kalendarza rysują się w tym samym tygodniu co twoje własne. Możesz przenieść albo zmienić taki trening samym w Veloq. Utrzymywanie twoich własnych wpisów w zgodzie z intervals.icu to przełącznik na stronie **{{label planReminder.pageTitle}}**, **{{label planExchange.switch}}**, wyłączony, dopóki go nie włączysz. Oba opisują [ekran Plan](../the-plan-screen/) i [wymiana planów](../../sources/exchanging-plans/).

Bez konta plan jest dokładnie taki sam, tylko nie ma otrzymanych treningów do narysowania.
