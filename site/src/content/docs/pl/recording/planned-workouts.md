---
title: "Zaplanowane treningi i trasy"
description: "Start treningu z kalendarza intervals.icu, jak przebiegają kroki i podążanie za zapisaną trasą podczas nagrywania."
sidebar:
  order: 4
translatedFrom: 0adf1851200b61a0170fb3ca6f90107f082f2a44
claims:
  - says: Planned workouts come from the intervals.icu calendar, and the record screen lists today's.
    proof: src/features/recording/components/RecordScreen.tsx
  - says: The plan is copied when the recording starts, and later changes to the calendar do not alter it.
    proof: src/features/recording/hooks/useInitRecordingEffect.ts
  - says: A timed step runs on the moving clock, a distance step on distance, and a step with neither waits for the athlete.
    proof: src/features/recording/lib/planFollow.ts
  - says: A target is shown in the plan's own units, with the figure worked out from the athlete's threshold beside it for power and heart rate.
    proof: src/features/recording/lib/planFollow.ts
  - says: The record screen also lists the lines of your own week plan for today and the ones on no day, and a line already recorded from is not offered again.
    proof: src/features/recording/lib/recordEntry.ts
  - says: A line of a running, riding or swimming line whose words read as timed or distance steps, such as 4x8min hard, 2min easy, shows those steps in its sheet beside a switch, off for a new line, and a recording started from the line follows them only once the switch is on.
    proof: src/app/sheets/plan-line.tsx
  - says: A target typed in a line's steps, such as 95-100% on a ride, becomes the step's target, converted by the threshold stored for the sport, and with none stored the percentage stands alone.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/plan_steps.rs
  - says: An activity saved from a line is joined to it, and the line's key is never sent with the upload.
    proof: src/features/recording/lib/saveReviewedRecording.ts
  - says: A planned strength line such as a lift with sets, reps and weight is read into an exercise, and a line that cannot be read becomes a note.
    proof: modules/veloqrs/rust/veloqrs/src/strength/plan_line.rs
  - says: Routes offered to follow are the athlete's own saved routes for the sport that start near the phone.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/nearby_routes.rs
  - says: A section cannot be followed, only a route.
    proof: src/features/recording/hooks/useNearbyRouteOverlay.ts
---

Jeśli planujesz trening w intervals.icu, Veloq może uruchomić plan za ciebie. Biblioteka bez kalendarza (same pliki, Garmin albo biblioteka zdrowia) nie ma zaplanowanych treningów do zaoferowania.

## Start z planu

Otwórz **{{label recording.startActivity}}**. Są tam wylistowane dzisiejsze zaplanowane treningi. Stuknij **{{label recording.startWithPlan}}** obok jednego, a plan zostanie dołączony. Nagrywanie startuje w sporcie samego treningu, chyba że na tym ekranie wybrałeś inny sport z tej samej rodziny, kolarstwa albo biegania. Więc **{{label activityTypes.VirtualRide}}** nad zaplanowaną jazdą zachowuje plan w pomieszczeniu, a **{{label activityTypes.Treadmill}}** nad zaplanowanym biegiem robi to samo. Każdy inny wybór albo brak wyboru zostawia sport treningu w spokoju, a sport, który jest tylko domyślny, nigdy nie zmienia planu.

{{walk feed-record}}

Veloq kopiuje plan, gdy zaczynasz. Jeśli zmienisz trening w intervals.icu w połowie, nagranie zachowuje kopię, z którą się zaczęło. Zakończona aktywność jest sparowana z wydarzeniem w kalendarzu, gdy się wysyła.

## Start z linii planu tygodnia

Linie twojego własnego planu tygodnia na dziś i te bez dnia są wylistowane pod treningami kalendarza z tym samym **{{label recording.startWithPlan}}**. Zapisany trening siłowy albo skopiowana sesja startuje ze swoich serii, a każda inna linia startuje zwykłe nagrywanie swojego sportu albo sportu, który wybrałeś z tej samej rodziny, jak wyżej. Gdy zapisujesz, aktywność jest łączona z linią, a linia, z której już nagrywano, nie jest oferowana ponownie. Odrzucenie nagrania zostawia linię taką, jaka była. Linia nigdy nie jest wysyłana do intervals.icu: z wysyłaniem jest sparowany tylko trening z kalendarza.

### Kroki w linii

Gdy słowa linii czytają się jako kroki dla jej sportu, na przykład `4x8min hard, 2min easy`, arkusz wylicza kroki z ich czasami i dystansami pod tekstem, obok **Podążaj za tymi krokami**. Przełącznik jest wyłączony dla nowej linii. Gdy jest włączony, nagranie zaczęte z linii przechodzi te kroki jak trening z kalendarza. Linia, której słowa nie czytają się jako kroki, zapisany trening siłowy i sport bez odczytu zostają tekstem i nie pokazują ani listy, ani przełącznika. Zmiana słów tak, żeby czytały się inaczej, wyłącza to tak.

Cel w słowach staje się celem kroku. Tak więc `4x8min @ 95-100%, 2min easy` na jeździe rowerem to cztery kroki po 8 minut przy 95 do 100 % FTP, a nagranie pokazuje pasek kroków. Veloq czyta `% FTP`, waty, strefę mocy, `% LTHR`, `% tętna maks.`, bpm, strefę tętna i tempo takie jak `4:30/km`. Procent albo strefa bez nazwanej miary to moc, i tylko na jeździe rowerem. Procent jest przeliczany na waty albo bpm według progu zapisanego dla sportu. Gdy żaden nie jest zapisany, procent zostaje sam. Słowa nazywające dwa cele, albo cel, którego Veloq nie umie umieścić, zostają słowami.

## Jak przebiegają kroki

- Krok czasowy odlicza na zegarze ruchu, więc pauza go nie zjada.
- Krok ustawiony dystansem kończy się, gdy go pokonasz.
- Krok bez jednego i drugiego czeka, aż stukniesz **Następny krok**.
- Cel pokazuje się tak, jak zapisał go plan, a dla mocy i tętna obok niego siedzi prawdziwa liczba z twojego progu, na przykład `75% FTP (180 W)`. Cel tempa zostaje taki, jak napisano.

Zmiana kroku jest pokazana na ekranie nagrywania. Nie jest wypowiadana, nie wibruje i nie pokazuje się na ekranie blokady, i nie zamyka okrążenia.

## Zaplanowana sesja siłowa

Zaplanowany trening siłowy jest czytany linia po linii. Linia taka jak `Squat 3x10 40 kg rest 90s` staje się ćwiczeniem z trzema seriami po dziesięć, czterdziestoma kilogramami i dziewięćdziesięciosekundowym odpoczynkiem. Zakres taki jak `3x8-12` planuje niższą liczbę. Linia, której Veloq nie potrafi odczytać, jest zachowana jako notatka, więc nic nie ginie. [Treningi siłowe](../strength-workouts/) mówią, jak nagrywana jest sesja.

## Podążanie za zapisaną trasą

Na ekranie nagrywania stuknij linię trasy na mapie albo wybierz **{{label recording.routeOverlay.title}}**. Veloq oferuje twoje własne zapisane trasy dla tego sportu, które zaczynają się w pobliżu, potem **{{label recording.routeOverlay.allRoutes}}**. Nic nie jest śledzone, dopóki nie wybierzesz, a za odcinkiem nie da się podążać.

Gdy podążasz, ekran pokazuje pozostały dystans. Następny zakręt jest pokazywany z wyprzedzeniem, a zejście z trasy jest pokazywane w chwili, gdy się dzieje, z jedną wibracją na Androidzie. Wskazówki zakrętów zostają na ekranie. [Podążanie za trasą](../../routes-and-sections/following-a-route/) ma zasady dla na trasie, poza nią i z powrotem.
