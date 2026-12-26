---
title: "Odpoczynek i talerze"
description: "Jak wybierany i liczony jest odpoczynek w treningu siłowym na żywo, jak wykrywany jest zapomniany trening i jak Veloq dobiera talerze do ciężaru."
sidebar:
  order: 3
translatedFrom: 41a842b093c7701fb3b6ce5db51b98af545bc320
claims:
  - says: A rest is off until you set one, and the menu lists a set of presets plus any stored value that is not among them.
    proof: src/features/recording/lib/strengthRest.ts#restOptions
  - says: A default rest is applied to an exercise when it is added, from the one set in Recording settings.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/strength/live.rs#take_default_rest
  - says: The rest steps by a fixed number of seconds while it runs.
    proof: modules/veloqrs/rust/veloqrs/src/strength/weight.rs#step_sizes
  - says: A workout started from an old session takes the median rest between its sets, rounded to a step and held within a range.
    proof: modules/veloqrs/rust/veloqrs/src/strength/live_edit/from_rows.rs#inferred_rest
  - says: Lifts done in turn with a short median rest between them are brought back as a superset.
    proof: modules/veloqrs/rust/veloqrs/src/strength/live_edit/from_rows.rs#SUPERSET_REST_SECS
  - says: Grouped lifts alternate set by set, and the rest waits for the end of the round.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/strength/live.rs
  - says: After a time with nothing ticked the workout is stopped at its last activity, and saved later.
    proof: modules/veloqrs/rust/veloqrs/src/strength/live_edit.rs#FORGOTTEN_AFTER_SECS
  - says: The end of a rest is a scheduled notification with the system's default sound, and a timer presents it when the app is in front.
    proof: src/features/recording/lib/liveActivity/restAlert.ts#notificationRestAlertPort
  - says: Weight steps are 2 kg for dumbbells and kettlebells, 2.5 kg for other equipment, and 5 lb.
    proof: modules/veloqrs/rust/veloqrs/src/strength/weight.rs#step_sizes
  - says: Weights are compared in whole micrograms, within a tolerance that absorbs a pound conversion.
    proof: modules/veloqrs/rust/veloqrs/src/strength/loading.rs#ROUNDING
  - says: A fixed dumbbell or kettlebell that is the weight asked for is used before any plates.
    proof: modules/veloqrs/rust/veloqrs/src/strength/loading.rs#load
  - says: A lift takes the bars of its own kind first, the lightest first, and a later kind only when no bar of an earlier one can make the weight.
    proof: modules/veloqrs/rust/veloqrs/src/strength/loading.rs#bar_kinds
  - says: Of the ways to make a weight, the one with the fewest plates is chosen, then the one with the heavier plates first.
    proof: modules/veloqrs/rust/veloqrs/src/strength/loading.rs#beats
  - says: Plates are shared by every side loaded at once, so two dumbbells share them over four sides.
    proof: modules/veloqrs/rust/veloqrs/src/strength/loading.rs#load
  - says: A weight the setup cannot make is answered with the nearest weights below and above.
    proof: modules/veloqrs/rust/veloqrs/src/strength/loading.rs#Loading
---

Ta strona dotyczy liczb stojących za dwiema rzeczami w treningu siłowym na żywo: odpoczynkiem między seriami i talerzami na sztandze.

## Odpoczynek

### Ustawianie

Odpoczynek jest **wyłączony**, dopóki go nie ustawisz. Dla jednego ćwiczenia albo jednej grupy ćwiczeń menu oferuje {{fact recording.restPresetsSeconds}} sekund, gdzie 0 oznacza wyłączony. Zapisana wartość, której nie ma na liście, jest do niej dodawana. Gdy odpoczynek trwa, możesz go zmieniać co 15 s. <!-- figure: the rest step of step_sizes in strength/weight.rs, a match arm no fact reader takes -->

Domyślny odpoczynek mieszka w **{{label recording.settings}}**, **{{label strength.equipment.group}}** i jest nadawany każdemu ćwiczeniu przy jego dodaniu.

### Odpoczynek odczytany ze starego treningu

Gdy zaczynasz od poprzedniej sesji, Veloq wylicza odpoczynek, który brałeś, z przerw między seriami, które widzi. Bierze **medianę**, zaokrągla do kroku {{fact recording.inferredRestStepSeconds}} s i trzyma między {{fact recording.inferredRestSeconds.min}} a {{fact recording.inferredRestSeconds.max}} s. Gdy nie ma przerwy do odczytania, zostawia odpoczynek nieustawiony.

Dwa ćwiczenia robione na zmianę, z medianą odpoczynku między nimi poniżej {{fact recording.supersetRestSeconds}} s, wracają jako **superseria**, a nie dwa osobne ćwiczenia.

### Ćwiczenia w grupie

Ćwiczenia w superserii albo obwodzie przeplatają się seria po serii. Odpoczynek czeka na koniec rundy, a nie między ćwiczeniami w niej.

### Zapomniany trening

Jeśli minie {{fact recording.forgottenHours}} godzin od najnowszego z: startu, ostatniej odhaczonej serii i początku odpoczynku, Veloq zatrzymuje trening w tym najnowszym momencie, żeby trening zostawiony włączony nie nagrał całego dnia. Zapisuje się sam {{fact recording.assumedSaveHours}} godzin po tym momencie, nigdy gdy jego podsumowanie jest na ekranie.

### Alert odpoczynku

Koniec odpoczynku to zwykłe zaplanowane powiadomienie z tytułem **{{label strength.nowBar.restOver}}** i domyślnym dźwiękiem systemu. Gdy aplikacja żyje, timer sam pokazuje alert zamiast zaplanowanego. Potrzebuje zezwolenia na powiadomienia. Alert znika, gdy zaczyna się następna seria i gdy trening zostaje zakończony, zapisany albo odrzucony.

System decyduje o dokładnym momencie dostarczenia zaplanowanego powiadomienia, a Android może dostarczyć je z opóźnieniem. Veloq zmierzył to tylko na emulatorze, a nie na telefonie, więc traktuj alert jak szturchnięcie, a nie stoper.

## Talerze

Wymieniasz, co masz, w **{{label recording.settings}}**, **{{label strength.equipment.group}}**, **{{label strength.equipment.title}}**: swoje **{{label strength.equipment.bars}}**, swoje **{{label strength.equipment.plates}}** i swoje **{{label strength.equipment.fixed}}**. Widok skupienia rysuje potem talerze na każdej stronie sztangi.

### Kroki

Stuknięcie ciężaru przesuwa go o jeden krok: 2 kg dla hantli i kettlebelli, 2,5 kg dla całej reszty, albo 5 lb, jeśli używasz funtów. Powtórzenie zmienia się o 1, a przytrzymanie o 5 sekund. <!-- figure: the step sizes of step_sizes in strength/weight.rs, a match arm no fact reader takes -->

### Jak powstaje ciężar

Veloq wybiera w tej kolejności:

{{diagram plates-are-chosen}}

1. **Element o stałym ciężarze.** Jeśli masz hantlę albo kettlebell o tym ciężarze, jest używany bez talerzy. Ćwiczenie hantlami oburącz potrzebuje dwóch, a jednostronne albo z kettlebellem jednego.
2. **Sztanga własnego rodzaju ćwiczenia.** Ćwiczenie ze sztangą bierze najpierw twoją sztangę prostą, najlżejszą jako pierwszą, a twoją sztangę łamaną tylko wtedy, gdy żadna prosta nie da tego ciężaru. Ćwiczenie nazwane od sztangi łamanej robi odwrotnie. Ćwiczenie hantlami bierze uchwyt hantli. Widok skupienia nazywa sztangę i jej ciężar.
3. **Najmniej talerzy.** Z możliwości zrobienia tego samego ciężaru na sztandze bierze tę z najmniejszą liczbą talerzy, a wśród nich tę z cięższymi talerzami najbliżej sztangi.

Talerze liczone są dla każdej strony ładowanej naraz. Dwie hantle mają dwa uchwyty i cztery strony, więc talerz, którego masz cztery, to jeden na każdą stronę, a para talerzy to jeden na stronę pojedynczej sztangi.

Ciężar jest porównywany w całych mikrogramach, z tolerancją {{fact recording.plateToleranceGrams}} g. To dość szeroko, żeby ciężar wpisany w funtach i przeliczony trafiał na talerze, które go tworzą, i dość wąsko, żeby żaden prawdziwy talerz nie został wzięty za inny.

### Ciężar, którego nie da się zrobić

Jeśli zestaw nie da tego ciężaru, Veloq go nie zaokrągla. Widok skupienia mówi o tym i podaje najbliższy ciężar poniżej i najbliższy powyżej, które twoje talerze potrafią zrobić, albo ten jeden, który istnieje, jeśli jest tylko jedna strona.

W **{{label strength.equipment.title}}** możesz też **{{label strength.equipment.share}}** swój zestaw, **{{label strength.equipment.import}}** cudzy i **{{label strength.equipment.clear}}**. Import zastępuje zestaw, który masz.
