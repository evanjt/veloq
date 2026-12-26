---
title: "Zaplanowane treningi i trasy"
description: "Start treningu z kalendarza intervals.icu, jak przebiegają kroki i podążanie za zapisaną trasą podczas nagrywania."
sidebar:
  order: 4
translatedFrom: 23049c78fc949a0acd8c50a158b32f59358ac15b
claims:
  - says: Planned workouts come from the intervals.icu calendar, and the record screen lists today's.
    proof: src/features/recording/components/RecordScreen.tsx
  - says: The plan is copied when the recording starts, and later changes to the calendar do not alter it.
    proof: src/features/recording/hooks/useInitRecordingEffect.ts
  - says: A timed step runs on the moving clock, a distance step on distance, and a step with neither waits for the athlete.
    proof: src/features/recording/lib/planFollow.ts
  - says: A target is shown in the plan's own units, with the figure worked out from the athlete's threshold beside it for power and heart rate.
    proof: src/features/recording/lib/planFollow.ts
  - says: The record screen also lists the sessions and races of your own week plan for today and the ones on no day, never a note, time away or a target, and a line already recorded from is not offered again.
    proof: src/features/recording/lib/recordEntry.ts
  - says: A line of a running, riding or swimming line whose words read as timed or distance steps, such as 4x8min hard, 2min easy, shows those steps in its sheet beside a switch, off for a new line, and a recording started from the line follows them only once the switch is on.
    proof: src/features/fitness/screens/PlanLineSheet.tsx
  - says: A target typed in a line's steps, such as 95-100% on a cycling workout, becomes the step's target, converted by the threshold stored for the sport, and with none stored the percentage stands alone.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/plan_steps.rs
  - says: An activity saved from a line is joined to it, and with Keep my plan in step off the line is never sent, and only a calendar workout's number goes with the upload.
    proof: src/features/recording/lib/saveReviewedRecording.ts
  - says: A line holding a strength workout keeps its own copy, taken when the workout was put on it, and starts from that copy, so a later change to the saved workout never alters a line already planned.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/plan_workouts.rs
  - says: A planned strength line such as a lift with sets, reps and weight is read into an exercise, and a line that cannot be read becomes a note.
    proof: modules/veloqrs/rust/veloqrs/src/strength/plan_line.rs
  - says: The plan entry chosen in a strength review is kept with the session, and a session saved by itself answers that entry.
    proof: modules/veloqrs/rust/veloqrs/src/strength/recording.rs
  - says: An open session or race of today or a past day can be given an activity afterwards, from its day, and the choice can be changed or removed with one Undo.
    proof: src/features/fitness/lib/weekPlanSheet.ts
  - says: A saved recording keeps when each followed step began and ended, in the saved activity's time, moved with the review's trim as laps are, and a step the trim took whole is dropped.
    proof: src/features/recording/lib/savedLaps.ts#rebaseSteps
  - says: A step log too long to keep loses its words first, and one too long even then is not kept, while the activity is saved.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/plan_step_logs.rs#bounded_body
  - says: An activity's page shows the plan entry it answers under its labels, and its menu adds it to an entry, changes its entry, adds a new entry from it, or says it is in no plan.
    proof: src/features/fitness/lib/activityPlan.ts
  - says: Routes offered to follow are the athlete's own saved routes for the sport that start near the phone.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/nearby_routes.rs
  - says: A section cannot be followed, only a route.
    proof: src/features/recording/hooks/useNearbyRouteOverlay.ts
---

Jeśli planujesz trening w intervals.icu, Veloq może uruchomić plan za ciebie. Biblioteka bez kalendarza (same pliki, Garmin albo biblioteka zdrowia) nie ma zaplanowanych treningów do zaoferowania, ale twój własny plan nadal działa. Jak go napisać, mówi [planowanie treningów](../../fitness/planning/).

## Start z planu

Otwórz **{{label recording.startActivity}}**. Są tam wylistowane dzisiejsze zaplanowane treningi. Stuknij **{{label recording.startWithPlan}}** obok jednego, a plan zostanie dołączony. Nagrywanie startuje w sporcie samego treningu, chyba że na tym ekranie wybrałeś inny sport z tej samej rodziny, kolarstwa albo biegania. Więc **{{label activityTypes.VirtualRide}}** nad zaplanowaną jazdą zachowuje plan w pomieszczeniu, a **{{label activityTypes.Treadmill}}** nad zaplanowanym biegiem robi to samo. Każdy inny wybór albo brak wyboru zostawia sport treningu w spokoju, a sport, który jest tylko domyślny, nigdy nie zmienia planu.

{{walk feed-record}}

Veloq kopiuje plan, gdy zaczynasz. Jeśli zmienisz trening w intervals.icu w połowie, nagranie zachowuje kopię, z którą się zaczęło. Zakończona aktywność jest sparowana z wydarzeniem w kalendarzu, gdy się wysyła.

## Start z linii planu tygodnia

Nowa linia biegu, jazdy lub pływania może wziąć kroki z **{{label weekPlan.buildSteps}}**, zanim zostanie zapisana. Gdy zmienisz kroki zapisanego treningu, Veloq pokaże nadchodzące wpisy, które mają jego kopię, każdy z przełącznikiem. Włącz te, które mają dostać zmianę, i naciśnij zastosuj. Jedno Cofnij przywraca je z powrotem. Kopie, które od tamtej pory edytowałeś, i dni, które już minęły, nie są pokazywane.

Sesje i wyścigi twojego własnego planu tygodnia na dziś i te bez dnia są wylistowane pod treningami kalendarza z tym samym **{{label recording.startWithPlan}}**. Notatka, czas wolny albo cel to coś do przeczytania, a nie do startu, więc nigdy nie są oferowane. Linia z treningiem siłowym startuje z jego własnej kopii, zrobionej, gdy położyłeś trening na linii, więc późniejsza zmiana albo usunięcie zapisanego treningu nigdy nie rusza linii już zaplanowanej. Skopiowana sesja startuje ze swoich serii, a każda inna linia startuje zwykłe nagrywanie swojego sportu albo sportu, który wybrałeś z tej samej rodziny, jak wyżej. Gdy zapisujesz, aktywność jest łączona z linią, a linia, z której już nagrywano, nie jest oferowana ponownie. Odrzucenie nagrania zostawia linię taką, jaka była. Linia zostaje w Veloq, chyba że włączysz **{{label planExchange.switch}}** na stronie **{{label planReminder.pageTitle}}**. Z nim linia jest wysyłana z dniem, sportem, słowami, czasem, dystansem, krokami i notatką, a może iść też parowanie. Bez niego z wysyłaniem idzie tylko numer treningu z kalendarza, jak dawniej. Zobacz [wymianę planów](../../sources/exchanging-plans/).

## Wybór wpisu, na który odpowiada nagranie

Podsumowanie nagrania ma wiersz **{{label recording.plan.row}}**, gdy nagranie pochodzi z wpisu albo ten tydzień trzyma otwarty. Pokazuje wpis albo **{{label recording.plan.choose}}**. Stuknij go, żeby wybrać inny otwarty wpis tygodnia, własny albo z kalendarza, albo **{{label recording.plan.none}}**. Nigdy nie pyta i nigdy nie wstrzymuje Zapisu. Wybór jest zapisywany w Veloq od razu, bez sieci, więc wpis od razu czyta się jako zrobiony. Numer treningu z kalendarza idzie do intervals.icu razem z wysyłaniem tylko wtedy, gdy wybrany wpis to trening, od którego zacząłeś. Każdy inny wybór albo żaden nie wysyła numeru. Brak wyboru po starcie z wpisu zostawia aktywność poza planem, więc własne parowanie kalendarza jej nie przywraca.

### Kroki w linii

Gdy słowa linii czytają się jako kroki dla jej sportu, na przykład `4x8min hard, 2min easy`, arkusz wylicza kroki z ich czasami i dystansami pod tekstem, obok **Podążaj za tymi krokami**. Przełącznik jest wyłączony dla nowej linii. Gdy jest włączony, nagranie zaczęte z linii przechodzi te kroki jak trening z kalendarza. Linia, której słowa nie czytają się jako kroki, zapisany trening siłowy i sport bez odczytu zostają tekstem i nie pokazują ani listy, ani przełącznika. Zmiana słów tak, żeby czytały się inaczej, wyłącza to tak.

Cel w słowach staje się celem kroku. Tak więc `4x8min @ 95-100%, 2min easy` w treningu kolarskim to cztery kroki po 8 minut przy 95 do 100 % FTP, a nagranie pokazuje pasek kroków. Veloq czyta `% FTP`, waty, strefę mocy, `% LTHR`, `% tętna maks.`, bpm, strefę tętna i tempo takie jak `4:30/km`. Procent albo strefa bez nazwanej miary to moc, i tylko w treningu kolarskim. Procent jest przeliczany na waty albo bpm według progu zapisanego dla sportu. Gdy żaden nie jest zapisany, procent zostaje sam. Słowa nazywające dwa cele, albo cel, którego Veloq nie umie umieścić, zostają słowami. <!-- figure: an example of a line's words, not a stored figure -->

## Przypisanie aktywności do wpisu później

Otwórz dzień wpisu z ekranu Planu. Sesja albo wyścig z dziś lub wcześniejszego dnia bez aktywności pokazuje **{{label weekPlan.chooseActivity}}**. Stuknij i wybierz z listy. Najpierw idą aktywności z własnego dnia wpisu, potem najbliższe dni, a strzałki przesuwają listę o tydzień. Nic nie jest wybierane za ciebie. Jedno stuknięcie wiersza przypisuje aktywność wpisowi i zamyka listę.

Aktywność już przypisana do innego wpisu mówi o tym w swoim wierszu, a zabranie jej ją przenosi: komunikat nazywa wpis, z którego pochodzi. Gdy wpis ma już aktywność, jego menu oferuje **{{label weekPlan.changeActivity}}**, **{{label weekPlan.addAnotherActivity}}** i **{{label weekPlan.removeActivity}}**, każda jako jedna zmiana z jednym Cofnij. Usunięcie aktywności, którą sparował intervals.icu, zostawia ją poza planem, więc następna synchronizacja jej nie przywraca. Parowanie zrobione przez intervals.icu mówi **{{label weekPlan.pairedOnSource}}**. Działa tak samo na twoich własnych wpisach i na treningach oraz wyścigach otrzymanych z kalendarza, i nic nie jest wysyłane do intervals.icu. Aktywność z innego dnia zostaje na swoim dniu. Tylko wpis pokazuje ją jako zrobioną.

## Wybór wpisu z aktywności

Aktywność, która odpowiada wpisowi planu, pokazuje wiersz **{{label weekPlan.planRow}}** pod swoimi etykietami, z nazwą wpisu i dniem. Stuknij go, żeby otworzyć ten dzień. Bez wpisu strona niczego nie rysuje i niczego nie sugeruje.

Menu aktywności ma **{{label weekPlan.addToPlan}}**, albo **{{label weekPlan.changePlanEntry}}**, gdy ma wpis. Lista pokazuje wpisy tygodnia z własnym dniem aktywności na początku, a strzałki przesuwają tydzień. Wpis, który już ma aktywność, mówi o tym, a ta jest dodawana obok. Na dole **{{label weekPlan.newFromActivity}}** bierze dzień, sport i nazwę aktywności i zostawia planowany czas i dystans pusty. **{{label weekPlan.notInPlan}}** pokazuje się tylko wtedy, gdy aktywność ma wpis. Każdy wybór to jedna zmiana z jednym Cofnij.

## Jak przebiegają kroki

- Krok czasowy odlicza na zegarze ruchu, więc pauza go nie zjada.
- Krok ustawiony dystansem kończy się, gdy go pokonasz.
- Krok bez jednego i drugiego czeka, aż stukniesz **{{label recording.workoutNext}}**. Przewodnik mówi **{{label recording.workoutPressNext}}** obok kroku i nie pokazuje odliczania.
- Rampa pokazuje cel, który osiągnąłeś, więc w połowie rampy od 100 do 200 W przewodnik czyta 150 W.
- Cel pokazuje się tak, jak zapisał go plan, a dla mocy i tętna obok niego siedzi prawdziwa liczba z twojego progu, na przykład `75% FTP (180 W)`. Cel tempa zostaje taki, jak napisano.

Gdy zapisujesz, Veloq trzyma razem z aktywnością, kiedy każdy krok się zaczął i skończył, a jej karta wykresów pokazuje je pod **{{label activityDetail.planSteps.title}}**. Zobacz [wnętrze aktywności](../../activities-and-the-map/inside-an-activity/). Przycięcie w podsumowaniu przesuwa kroki razem z sobą, tak jak okrążenia, a krok przycięty w całości znika. Krok, do którego nie dotarłeś, zostaje na liście jako **{{label activityDetail.planSteps.notReached}}**. Bardzo długi plan trzyma kroki bez ich słów, a zbyt długi nawet wtedy nie trzyma żadnych. Aktywność zapisuje się tak czy tak.

Zmiana kroku jest pokazana na ekranie nagrywania. Ekran blokady pokazuje bieżący krok, jego cel i pozostały czas albo dystans, na przykład `Step 3 of 8 · 250–270 W · 2:40 left`: na Androidzie w powiadomieniu, na iPhonie w Live Activity. Krok ustawiony ani czasem, ani dystansem mówi, że czeka na ciebie. Zmiana kroku nie jest wypowiadana. Każdy krok, który się kończy, zamyka okrążenie na swojej granicy, więc okrążenia zgadzają się z planem. Telefon wibruje raz przy każdej zmianie tylko wtedy, gdy włączysz Wibruj przy każdym kroku na stronie planu treningowego, wyłączone, dopóki tego nie zrobisz.

## Udostępnianie kroków jako pliku treningu

Otwórz zapisaną linię planu tygodnia, która czyta się jako kroki, a **{{label weekPlan.shareFit}}** wyśle je jako plik treningu FIT, który otworzy aplikacja albo urządzenie czytające pliki treningów. Procenty progu są przeliczane na waty albo uderzenia na minutę według twoich zapisanych progów. Cel, którego plik nie utrzyma, jest pomijany, a arkusz mówi nad przyciskiem, który krok co stracił: rampa zostaje jako swój zakres, zakres stref jako pierwsza strefa, procent bez zapisanego progu jest porzucany, a notatki poza polem są ucinane. Zmień linię i zapisz ją przed udostępnieniem, bo plik powstaje z zapisanej linii.

## Zaplanowana sesja siłowa

Zaplanowany trening siłowy jest czytany linia po linii. Linia taka jak `Squat 3x10 40 kg rest 90s` staje się ćwiczeniem z trzema seriami po dziesięć, czterdziestoma kilogramami i dziewięćdziesięciosekundowym odpoczynkiem. Zakres taki jak `3x8-12` planuje niższą liczbę. Linia, której Veloq nie potrafi odczytać, jest zachowana jako notatka, więc nic nie ginie. [Treningi siłowe](../strength-workouts/) mówią, jak nagrywana jest sesja.

Podsumowanie sesji siłowej ma ten sam wiersz **{{label recording.plan.row}}**, pod jej nazwą. Wybór jest trzymany razem z sesją, więc sesja, która zapisuje się sama, po nowym starcie albo po długim oczekiwaniu, odpowiada wpisowi, który tam wybrałeś.

## Podążanie za zapisaną trasą

Na ekranie nagrywania stuknij linię trasy na mapie albo wybierz **{{label recording.routeOverlay.title}}**. Veloq oferuje twoje własne zapisane trasy dla tego sportu, które zaczynają się w pobliżu, potem **{{label recording.routeOverlay.allRoutes}}**. Nic nie jest śledzone, dopóki nie wybierzesz, a za odcinkiem nie da się podążać.

Gdy podążasz, ekran pokazuje pozostały dystans. Następny zakręt jest pokazywany z wyprzedzeniem, a zejście z trasy jest pokazywane w chwili, gdy się dzieje, z jedną wibracją na Androidzie. Wskazówki zakrętów zostają na ekranie. [Podążanie za trasą](../../routes-and-sections/following-a-route/) ma zasady dla na trasie, poza nią i z powrotem.
