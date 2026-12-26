---
title: "Treningi siłowe"
description: "Nagrywanie sesji z ciężarami seria po serii, odpoczynek między seriami, ustawianie gryfów i talerzy oraz wprowadzanie i wyprowadzanie treningów."
sidebar:
  order: 5
translatedFrom: 26e09099d3ade8e689e444a455d9cb5bea5493c7
claims:
  - says: Weight Training opens the strength recorder, which starts empty, from a plan, from a previous session or from a saved workout.
    proof: src/features/recording/components/StrengthStart.tsx
  - says: A workout can be saved and started again, and the phone cannot rename or delete a saved workout.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/strength/saved.rs
  - says: Lifts grouped as a superset or circuit alternate set by set, and rest waits for the end of the round.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/strength/live.rs
  - says: An exercise that is added brings the sets from the last session that had it.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/strength/live.rs
  - says: Rest is off until it is set, and has presets to choose from.
    proof: src/features/recording/lib/strengthRest.ts
  - says: A live workout is kept in the database as it changes, so it survives a restart, and only one is live at a time.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/strength/live.rs
  - says: Warm-up sets are left out of the saved file and the summary.
    proof: modules/veloqrs/rust/veloqrs/src/strength/summary.rs
  - says: The equipment screen lists bars, plates and fixed weights, and the focus view draws the plates for each side.
    proof: modules/veloqrs/rust/veloqrs/src/strength/loading.rs
  - says: Plates are chosen by the fewest plates, then the heaviest first, and when a weight cannot be made the nearest two are named.
    proof: modules/veloqrs/rust/veloqrs/src/strength/loading.rs
  - says: On Android a Garmin watch running Veloq's data field follows the live workout, its presses move the workout on the phone, and the last one can be undone.
    proof: src/features/recording/lib/strengthWatch.ts
  - says: A lift the watch pauses shows how far in it paused and your sets, can be finished at the pause or resumed on the phone, and offers to finish once the watch has gone quiet.
    proof: src/features/recording/components/StrengthWatchPaused.tsx
  - says: The watch sheet names the watch, says when it was last heard and whether the plan is on it, and offers the fix, such as sending the plan again, when something is wrong.
    proof: src/features/recording/components/StrengthWatchSheet.tsx
  - says: A strength entry of today's plan, or one on any day of this week, that holds sets and is not yet answered heads the watch's start list, and a lift begun from it uses the entry's own sets and answers the entry when finished.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/strength/watch_link.rs
  - says: A stopped workout left on its review is saved when the watch starts the next one, and one with no set ticked is put aside instead.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/strength/live.rs#start_live_strength_session_with
  - says: A stopped workout saves itself a while after its stop, or once the watch's copy is stored, and one left running is stopped at the last thing done and saved later, never while its review is on screen.
    proof: modules/veloqrs/rust/veloqrs/src/strength/recording.rs#settle_due_lift
  - says: A stopped workout's review offers Start another workout, which saves the stopped one, and a lift that ended with no set ticked waits on the start screen for a day to be logged by hand or discarded.
    proof: modules/veloqrs/rust/veloqrs/src/objects/strength_live.rs#start_data
  - says: A watch press lands on the set it was made for after sets are added or removed on the phone, and of one set changed on both, the later change to its reps or weight stands.
    proof: modules/veloqrs/rust/veloqrs/src/strength/watch_link/apply.rs#take_press
  - says: A workout is finished with a name, and one line per exercise can be written into the activity's description.
    proof: modules/veloqrs/rust/veloqrs/src/strength/summary.rs
  - says: On a lift this phone recorded, the page lists the recordings of that day from elsewhere to pair with.
    proof: src/features/activity/components/LiftPairingControl.tsx#LiftPairingControl
  - says: A paired lift's Where it is list says its sources are linked as one activity and unpairs it, or says why it cannot be unpaired.
    proof: src/features/activity/components/ActivityPlaces.tsx#ActivityPlacesList
  - says: Pairing puts the phone's session, sets and sources onto the watch's recording, keeps the phone's file beside the watch's, and the phone's own row goes.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/lift_pairing.rs#pair_lift
  - says: The watch's sets are set aside when the phone's sets replace them, so parting gives them back.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/lift_pairing.rs#set_aside_partner_sets
  - says: Unpairing stores the phone's side again from its own file, and the row keeps the rest.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/lift_pairing.rs#part_lift
  - says: A pair made or parted by hand is kept through later syncs, and a recording parted from its pair is not paired again by Veloq.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/lift_pairing.rs#holds_parted
  - says: When intervals.icu already holds the watch's copy, the phone's lift upload is closed as landed and nothing is sent; otherwise it is owed under the paired workout.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/ride_uploads.rs#settle_on_join
  - says: When the watch's file holds finished sets after every set the phone has, the lift's page asks once whether to keep the phone's sets or add the watch's with blank reps, and the answer is kept.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/lift_pairing.rs#watch_question_of
---

Sesja siłowa jest nagrywana seria po serii, nie jako zegar i mapa. Veloq zachowuje ciężar, powtórzenia i odpoczynek dla każdej serii oraz tętno, jeśli sparowany jest czujnik.

## Start

Otwórz **{{label recording.startActivity}}**, wybierz Trening siłowy i go uruchom. Ekran startu oferuje:

- **{{label strength.recorder.startEmpty}}**.
- **{{label recording.startWithPlan}}**, gdy twój kalendarz ma na dziś trening siłowy.
- **{{label strength.recorder.logPast}}**, formularz dla sesji, której nie nagrywałeś na żywo.
- **{{label strength.recorder.import}}**, dla pliku treningu.
- Listę twoich ostatnich treningów, żeby zacząć jeszcze raz. Dwie sesje z tymi samymi ćwiczeniami liczą się jako jeden wpis.
- **{{label strength.recorder.savedWorkouts}}** i **{{label strength.recorder.removedWorkouts}}**, które możesz przywrócić. Zapisany trening można uruchomić i udostępnić z telefonu. Zmiana nazwy albo usunięcie jednego robi się w połączonej przeglądarce, nie na telefonie.
- **{{label strength.build.title}}**, który zapisuje trening bez jego rozpoczynania. Zobacz niżej.

{{gallery strength-start history}}

## Budowanie treningu

**{{label strength.build.title}}** wymienia twoje ćwiczenia po kolei. Każde ćwiczenie ma swoje serie, a stuknięcie serii otwiera jej powtórzenia albo czas, ciężar i rozgrzewkę na klawiaturze. **{{label strength.recorder.addExercise}}** otwiera wybór ćwiczeń. Dwa przyciski przesuwają ćwiczenie w górę albo w dół, a **{{label strength.recorder.groupWithNext}}** robi z niego grupę z następnym. Odpoczynek po ćwiczeniu albo po jego grupie ma własny stepper. Nic nie wymaga przeciągania.

Każda seria, którą zbudujesz, jest serią zaplanowaną. Nic nie jest zrobione, dopóki tego nie zrobisz. Zapisany trening potrzebuje nazwy i pojawia się pod **{{label strength.recorder.savedWorkouts}}**.

Ta sama strona otwiera się z wpisu planu w dniu Treningu siłowego: **{{label weekPlan.buildWorkout}}** buduje własną kopię wpisu, a **{{label strength.build.saveForReuse}}** zachowuje ją też jako zapisany trening. Późniejsza zmiana zapisanego treningu nigdy nie zmienia wpisu, który z niego zbudowano. Czas wpisu zostaje pusty, dopóki go nie wpiszesz, bo Veloq nie wylicza go z serii.

## W trakcie treningu

Każde ćwiczenie ma wiersz dla każdej serii: ciężar, powtórzenia i ptaszek. Stuknij liczbę, żeby ją wpisać, stuknij ptaszek, gdy seria jest skończona. Zmiana w serii przenosi się na serie pod nią, które miały tę samą wartość. Menu serii oznacza ją jako rozgrzewkę, stronę lewą lub prawą albo robi ją następną. Menu ćwiczenia ustawia jego odpoczynek, usuwa je albo grupuje z tym powyżej lub poniżej.

Dwa zgrupowane ćwiczenia to **{{label strength.recorder.superset}}**, a trzy lub więcej to **{{label strength.recorder.circuit}}**. Wykonuje się je na zmianę seria po serii, a odpoczynek czeka do końca rundy.

Dodane ćwiczenie przynosi serie z ostatniej sesji, która je miała, oznaczone tym, jak dawno, więc zaczynasz od tego, co robiłeś. Ćwiczenie nowe dla ciebie zaczyna się od jednej pustej serii.

{{gallery strength-live-workout mid-set}}

Pasek u dołu nazywa serię, którą masz w ręku. Podczas odpoczynku odlicza, z przyciskiem do jego wydłużenia lub skrócenia i drugim do rozpoczęcia następnej serii.

Gdy kończysz serię, jej arkusz pokazuje liczbę, którą zrobiłeś, i odlicza w przycisku potwierdzenia od {{fact recording.setConfirmSeconds}}. Zostaw go w spokoju, a liczba zostanie potwierdzona, gdy odliczanie dojdzie do zera. Stuknięcie arkusza zatrzymuje odliczanie, a seria czeka, aż ją potwierdzisz.

{{gallery strength-live-workout resting}}

**{{label strength.focus.open}}** pokazuje jedną serię naraz dużą czcionką, z odliczaniem odpoczynku i pracującymi mięśniami. Jego przycisk zwijania w dolnym rogu albo Wstecz wraca do pełnego treningu z tą samą serią w ręku.

{{gallery strength-focus set}}

{{gallery strength-focus rest}}

Na Androidzie zegarek Garmin z polem danych Veloq idzie za treningiem razem z tobą. Dostaje plan, gdy trening się zaczyna, i po każdej zmianie, którą zrobisz na telefonie, a naciśnięcie okrążenia na zegarku odhacza też serię tutaj. Mały znak zegarka w nagłówku mówi, czy zegarek jest połączony, wciąż czeka na plan, czy już nie odpowiada. **{{label strength.watch.undo}}** cofa ostatnie naciśnięcie z zegarka i cofa razem z nim zegarek. Bez zegarka nic się nie zmienia. Seria, którą zegarek wyśle późno, nadal się liczy: ląduje w treningu, nawet gdy zatrzymałeś go albo zakończyłeś na telefonie, a trening, który tu odrzucisz, jest trzymany poza widokiem przez {{fact recording.watchKeepDays}} dni na wypadek, gdyby zegarek miał coś jeszcze do powiedzenia. Każde naciśnięcie znajduje serię, dla której je zrobiono, nawet gdy w międzyczasie dodałeś albo usunąłeś serie tutaj. Zmień powtórzenia albo ciężar tej samej serii w obu miejscach, a wygrywa późniejsza zmiana.

Nagłówek trzyma zegar i zrobione serie. Gdy tętno dopływa, pokazuje też ostatni odczyt obok śladu z ostatnich kilku minut.

{{gallery strength-live-header heart-rate}}

Stuknij znak zegarka, żeby otworzyć **{{label strength.watch.sheet.title}}**. Nazywa zegarek, mówi, jak dawno Veloq ostatnio o nim słyszał, i mówi, czy plan jest na zegarku, czy jeszcze w drodze. Gdy coś jest nie tak, przycisk oferuje naprawę, na przykład ponowne wysłanie planu. Wiersz na dole otwiera stronę zegarka Garmin.

{{gallery strength-watch-sheet plan-on-watch}}

{{gallery strength-watch-sheet plan-on-its-way}}

Wstrzymaj trening na zegarku, a telefon pójdzie za nim. Ekran ustępuje miejsca **{{label strength.recorder.pausedOnWatch}}**, z tym, jak daleko w treningu wstrzymano, i twoimi seriami takimi, jakie były. **{{label strength.recorder.resumePaused}}** oddaje trening telefonowi. **{{label strength.recorder.finishPaused}}** przechodzi do podsumowania, które kończy trening w chwili wstrzymania. Jeśli zegarek potem ucichnie, Veloq oferuje zakończenie treningu w chwili, gdy go wstrzymano.

{{gallery strength-watch-paused paused}}

{{gallery strength-watch-paused offer}}

Zaplanowałeś sesję siłową na dziś albo na dowolny dzień tego tygodnia? Gdy żaden trening nie trwa, otwiera listę startu zegarka, zaraz po pustym treningu, oznaczona Dziś albo Dowolny dzień. Zacznij ją stamtąd, a trening pójdzie z własnych serii wpisu, a potem odpowie wpisowi, gdy go skończysz. Odrzuć trening, a wpis zostaje otwarty. Wpis, który jest tylko słowami, nie ma serii, więc nie jest wymieniony. Taki, na który odpowiedziałeś albo który usunąłeś od wysłania listy, niczego nie startuje, a zegarek dostaje listę jeszcze raz.

Zacząłeś następny trening na zegarku, gdy poprzedni czekał w podsumowaniu? Nic się nie stało. Veloq zapisuje zatrzymany trening pod zwykłą nazwą, z każdą zaznaczoną serią, a nowy toczy się dalej. Zatrzymany trening bez zaznaczonej serii jest odkładany, a nie zapisywany.

Wszystko o połączeniu mieści się na jednej stronie: **{{label remoteLink.title}}**, potem **{{label garminWatch.title}}** pod **{{label remoteLink.groupWatches}}**. Górna karta nazywa zegarek, mówi, na czym stoi połączenie (połączony, plan w drodze, plan na zegarku, poza zasięgiem) i oferuje następny krok, gdy jest potrzebny, na przykład **{{label garminWatch.action.sendPlanAgain}}**. **{{label garminWatch.sections.title}}** wymienia to, co zegarek trzyma, i to, co wysłano, ale jeszcze nie potwierdzono. **{{label garminWatch.syncNow}}** wysyła odcinki, których zegarkowi brakuje, i pyta go, co trzyma. **{{label garminWatch.helpTitle}}** składa kroki konfiguracji, stan instalacji ekranu podnoszenia, przycisk testowy i ostatnią aktywność połączenia.

Ekran Veloq dodaje się na zegarku, raz dla każdego sportu. Kroki są na stronie [Zegarek Garmin](../garmin-watch/).

Żeby słyszeć zegarek przy zablokowanym telefonie, Android potrzebuje, żeby Veloq miał urządzenia w pobliżu. Powiedz nie, a zegarek nadal podąża, gdy Veloq jest na ekranie.

Odpoczynek jest wyłączony, dopóki go nie włączysz. Wybierz domyślny w **{{label recording.settings}}** albo ustaw go dla jednego ćwiczenia. Gdy odpoczynek się kończy, dostajesz powiadomienie z następną serią, na Androidzie i iPhonie, więc możesz zostawić ekran. Na Androidzie powiadomienie może przyjść z opóźnieniem, bo Veloq nie prosi o dokładne alarmy.

Zapomniałeś zapisać? Veloq ma to z głowy. Trening, który zatrzymałeś, zapisuje się sam {{fact recording.forgottenHours}} godzin później albo od razu, gdy nadejdzie własna kopia treningu z zegarka. Ten, który został włączony bez niczego zaznaczonego przez {{fact recording.forgottenHours}} godzin, jest zatrzymywany w chwili ostatniej rzeczy, którą zrobiłeś, i zapisuje się sam {{fact recording.assumedSaveHours}} godzin później. Nic nie zapisuje się samo, gdy jego podsumowanie jest na ekranie, nazwa, którą tam wpisałeś, jest tą, którą dostanie, wpis planu, który tam wybrałeś, jest tym, któremu odpowie, a przy zamkniętej aplikacji wszystko dzieje się przy następnym otwarciu. Każda zmiana jest zachowywana w miarę wprowadzania, więc zamknięcie aplikacji niczego nie traci.

## Gryfy i talerze

W **{{label recording.settings}}** ekran **{{label strength.equipment.title}}** to miejsce, w którym wymieniasz gryfy, talerze oraz stałe hantle i odważniki, które masz.

{{walk recording-equipment}}

Gdy je wymienisz, widok skupienia pokazuje, które talerze idą na każdą stronę. Używa najmniejszej liczby talerzy, potem najcięższych najpierw. Ciężar, którego nie da się zrobić, jest zgłaszany z najbliższym poniżej i powyżej. Ćwiczeniu ze sztangą oferowana jest sztanga przed gryfem łamanym. **{{label strength.equipment.share}}** i **{{label strength.equipment.import}}** przenoszą ustawienia między telefonami.

## Nagrywanie z zegarkiem

Podnoszenie można nagrywać na tym telefonie i na zegarku jednocześnie. Nagranie telefonu to sesja, którą tu prowadziłeś, z jej seriami, powtórzeniami i odpoczynkiem. Nagranie zegarka to własny plik zegarka, z odczytami, które zegarek zrobił, i dociera do Veloq z dowolnego połączonego źródła, którym przyszło.

Gdy oba działają jednocześnie przez co najmniej połowę krótszego, Veloq robi z nich jeden trening, jak opisuje [która liczba wygrywa](../../sources/advanced/which-figure-wins/). Gdy tak nie jest, sparuj je sam. Otwórz podnoszenie na tym telefonie, wybierz **{{label strength.pairWithWatch}}** i wskaż nagranie z tego dnia. Serie telefonu zastępują wtedy serie zegarka w jednym treningu, a plik telefonu jest zachowany obok pliku zegarka.

**{{label strength.unpair}}**, na liście **{{label activity.places.title}}** podnoszenia, oddaje oba takie, jakie były: podnoszenie telefonu jest zapisywane ponownie z własnego pliku, a serie zegarka wracają.

Para zrobiona ręcznie zostaje sparowana przez późniejsze synchronizacje, a rozstanie zostaje rozstaniem. Veloq nie paruje rozdzielonego nagrania ponownie sam.

Podnoszenie, które śledził twój zegarek, czeka, aż kopia zegarka dotrze przez intervals.icu, zanim plik telefonu zostanie wysłany. Jeśli kopia dotrze, nic więcej nie jest wysyłane dla podnoszenia telefonu. Jeśli minie doba bez niej, Veloq raz sprawdza ten dzień w intervals.icu. Podnoszenie z tej samej sesji, które tam jest, zostaje, a nic nie jest wysyłane. W przeciwnym razie podnoszenie telefonu jest wysyłane pod sparowanym treningiem, tak samo każde kolejne, aż znów dotrze kopia zegarka. Gdy czeka, lista **{{label activity.places.title}}** podnoszenia pokazuje „Czeka na kopię z zegarka”. **Wyślij teraz** pomija czekanie. Podnoszenie, którego żaden zegarek nie śledził, jest wysyłane od razu.

Zegarek może trzymać serię, o której twój telefon nigdy nie usłyszał, na przykład zrobioną po ostatnim naciśnięciu. Gdy jego plik ma skończone serie po każdej serii, którą ma telefon, strona podnoszenia pyta raz: **{{label strength.watchQuestion.keep}}** albo **{{label strength.watchQuestion.add}}**. Dodanie wstawia każdą serię z jej czasem i pustymi powtórzeniami, do uzupełnienia przez ciebie. Twoja odpowiedź jest zapamiętana dla tego pliku, więc Veloq nie pyta ponownie, nawet po rozparowaniu i ponownym sparowaniu.

## Kończenie

Zakończ pokazuje czas trwania, serie, całkowitą objętość i średnie tętno, jeśli jest. Nadaj sesji nazwę.

Nie jesteś gotowy wrócić do zatrzymanego treningu? **{{label strength.recorder.startAnother}}** w podsumowaniu zabiera cię na ekran startu, a start stamtąd najpierw zapisuje zatrzymany. Gdy trwa inny trening, powrót do starego jest odmawiany, z linią mówiącą dlaczego.

Trening, który skończył się bez zaznaczonej serii, nie jest zapisywany. Przez dzień czeka na ekranie startu jako linia z godziną rozpoczęcia, gdzie **{{label strength.recorder.untickedLog}}** otwiera formularz z wypełnioną długością, a **{{label strength.recorder.untickedDiscard}}** go usuwa. Potem znika. Taki z tętnem albo zaznaczoną rozgrzewką zostaje w twoich nagraniach i nigdy nie jest usuwany bez twojej prośby.

Serie rozgrzewkowe zostają poza zapisanym plikiem i podsumowaniem. Jeśli zostawisz włączone **Podsumowanie siły** w ustawieniach nagrywania, jedna linia na ćwiczenie jest zapisywana w opisie aktywności w intervals.icu, a potem twoje własne notatki.

Sesje wysyłają się według tych samych reguł co każde nagranie. Zobacz [twoja pierwsza aktywność](../your-first-activity/). Dla reszty, liczb talerzy i limitów zobacz [odpoczynek i talerze](../advanced/rest-and-plates/).
