---
title: "Treningi siłowe"
description: "Nagrywanie sesji z ciężarami seria po serii, odpoczynek między seriami, ustawianie gryfów i talerzy oraz wprowadzanie i wyprowadzanie treningów."
sidebar:
  order: 5
translatedFrom: 293ee422a3fcd97ba6088113f3413868aa12a199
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
  - says: A workout is finished with a name, a rating and an option to save it as a workout, and one line per exercise can be written into the activity's description.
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

{{gallery strength-start history}}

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

Na Androidzie zegarek Garmin z polem danych Veloq idzie za treningiem razem z tobą. Dostaje plan, gdy trening się zaczyna, i po każdej zmianie, którą zrobisz na telefonie, a naciśnięcie okrążenia na zegarku odhacza też serię tutaj. Mały znak zegarka w nagłówku mówi, czy zegarek jest połączony, wciąż czeka na plan, czy już nie odpowiada. **{{label strength.watch.undo}}** cofa ostatnie naciśnięcie z zegarka i cofa razem z nim zegarek. Bez zegarka nic się nie zmienia. Seria, którą zegarek wyśle późno, nadal się liczy: ląduje w treningu, nawet gdy zatrzymałeś go albo zakończyłeś na telefonie, a trening, który tu odrzucisz, jest trzymany poza widokiem przez {{fact recording.watchKeepDays}} dni na wypadek, gdyby zegarek miał coś jeszcze do powiedzenia.

Żeby słyszeć zegarek przy zablokowanym telefonie, Android potrzebuje, żeby Veloq miał urządzenia w pobliżu. Powiedz nie, a zegarek nadal podąża, gdy Veloq jest na ekranie.

Odpoczynek jest wyłączony, dopóki go nie włączysz. Wybierz domyślny w **{{label recording.settings}}** albo ustaw go dla jednego ćwiczenia. Gdy odpoczynek się kończy, dostajesz powiadomienie z następną serią, na Androidzie i iPhonie, więc możesz zostawić ekran. Na Androidzie powiadomienie może przyjść z opóźnieniem, bo Veloq nie prosi o dokładne alarmy.

Jeśli zapomnisz zakończyć, Veloq pyta po {{fact recording.forgottenHours}} godzinach bez niczego zaznaczonego, czy zakończyć trening od chwili, w której ostatnio coś zrobiłeś. Każda zmiana jest zachowywana w miarę wprowadzania, więc zamknięcie aplikacji niczego nie traci.

## Gryfy i talerze

W **{{label recording.settings}}** ekran **{{label strength.equipment.title}}** to miejsce, w którym wymieniasz gryfy, talerze oraz stałe hantle i odważniki, które masz.

{{walk recording-equipment}}

Gdy je wymienisz, widok skupienia pokazuje, które talerze idą na każdą stronę. Używa najmniejszej liczby talerzy, potem najcięższych najpierw. Ciężar, którego nie da się zrobić, jest zgłaszany z najbliższym poniżej i powyżej. Ćwiczeniu ze sztangą oferowana jest sztanga przed gryfem łamanym. **{{label strength.equipment.share}}** i **{{label strength.equipment.import}}** przenoszą ustawienia między telefonami.

## Nagrywanie z zegarkiem

Podnoszenie można nagrywać na tym telefonie i na zegarku jednocześnie. Nagranie telefonu to sesja, którą tu prowadziłeś, z jej seriami, powtórzeniami i odpoczynkiem. Nagranie zegarka to własny plik zegarka, z odczytami, które zegarek zrobił, i dociera do Veloq z dowolnego połączonego źródła, którym przyszło.

Gdy oba działają jednocześnie przez co najmniej połowę krótszego, Veloq robi z nich jeden trening, jak opisuje [która liczba wygrywa](../../sources/advanced/which-figure-wins/). Gdy tak nie jest, sparuj je sam. Otwórz podnoszenie na tym telefonie, wybierz **{{label strength.pairWithWatch}}** i wskaż nagranie z tego dnia. Serie telefonu zastępują wtedy serie zegarka w jednym treningu, a plik telefonu jest zachowany obok pliku zegarka.

**{{label strength.unpair}}**, na liście **{{label activity.places.title}}** podnoszenia, oddaje oba takie, jakie były: podnoszenie telefonu jest zapisywane ponownie z własnego pliku, a serie zegarka wracają.

Para zrobiona ręcznie zostaje sparowana przez późniejsze synchronizacje, a rozstanie zostaje rozstaniem. Veloq nie paruje rozdzielonego nagrania ponownie sam.

Podnoszenie telefonu jest wysyłane do intervals.icu jak każde nagranie. Jeśli intervals.icu ma już kopię zegarka, nic więcej nie jest wysyłane dla podnoszenia telefonu. W przeciwnym razie podnoszenie jest wysyłane pod sparowanym treningiem.

## Kończenie

Zakończ pokazuje czas trwania, serie, całkowitą objętość i średnie tętno, jeśli jest. Nadaj sesji nazwę i ocenę, a **{{label strength.recorder.saveAsWorkout}}** wybierz, jeśli chcesz od niej zaczynać znowu.

Serie rozgrzewkowe zostają poza zapisanym plikiem i podsumowaniem. Jeśli zostawisz włączone **Podsumowanie siły** w ustawieniach nagrywania, jedna linia na ćwiczenie jest zapisywana w opisie aktywności w intervals.icu, a potem twoje własne notatki.

Sesje wysyłają się według tych samych reguł co każde nagranie. Zobacz [twoja pierwsza aktywność](../your-first-activity/). Dla reszty, liczb talerzy i limitów zobacz [odpoczynek i talerze](../advanced/rest-and-plates/).
