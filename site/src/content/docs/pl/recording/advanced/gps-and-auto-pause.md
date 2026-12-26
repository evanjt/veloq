---
title: "GPS i automatyczna pauza"
description: "Jak często telefon jest pytany o pozycję, które pozycje Veloq zachowuje, co robi, gdy sygnał znika, i kiedy aktywność sama się wstrzymuje."
sidebar:
  order: 1
translatedFrom: 92cd0d08883ab58c271969e4d53eb0f409b7dd02
claims:
  - says: The three presets differ in the accuracy asked of the phone and the time between fixes, and none has a distance filter.
    proof: src/features/recording/lib/gpsConfig.ts#GPS_MODE_OPTIONS
  - says: A fix less accurate than the accuracy filter is dropped, and a fix with no accuracy figure is kept.
    proof: src/features/recording/lib/gpsQuality.ts#gpsFixKept
  - says: The accuracy filter and the auto-pause settings have a range the athlete may set them within.
    proof: src/features/recording/stores/RecordingPreferencesStore.ts#ACCURACY_REJECT_BOUNDS_M
  - says: A fix dated before the activity began, or not newer than the last one kept, is dropped.
    proof: src/features/recording/stores/RecordingStore.ts#addGpsPoint
  - says: A jump implying more than a ceiling speed for the sport is refused, and after a number of fixes that agree with each other the track continues from the new place, adding no distance across the jump.
    proof: src/features/recording/stores/RecordingStore.ts#REANCHOR_AFTER
  - says: The ceiling is set by the sport's family, and a sport outside running and walking takes the cycling ceiling.
    proof: src/features/recording/lib/sportCategoryDetector.ts#getMaxPlausibleSpeed
  - says: Distance is the sum of the straight-line steps between kept fixes, and speed is a step over its time.
    proof: src/features/recording/stores/RecordingStore.ts#addGpsPoint
  - says: Elevation gain on the live tile is worked from the mean of three readings and counts a climb once it clears a margin, while the review, the saved recording and the uploaded file read the engine's own figure.
    proof: src/features/recording/lib/elevationChange.ts#ELEVATION_GAIN_HYSTERESIS_M
  - says: With no fix since the activity began, a banner shows after one wait and takes its buttons after a longer one, unless the approximate-grant banner was shown first. None of them is a dialog. A signal lost later shows the banner only.
    proof: src/features/recording/hooks/useGpsSessionEffect.ts#useGpsSessionEffect
  - says: A refused location permission pauses the activity, and an approximate grant drops every fix.
    proof: src/features/recording/hooks/useGpsSessionEffect.ts#showApproximateLine
  - says: Auto-pause is on by default, runs only in GPS mode, and its stop speed depends on the sport's family.
    proof: src/features/recording/lib/sportCategoryDetector.ts#DEFAULT_AUTO_PAUSE_KMH
  - says: A sport outside cycling and running takes the walking stop speed.
    proof: src/features/recording/lib/sportCategoryDetector.ts#autoPauseCategory
  - says: Auto-pause waits a set time below the stop speed and resumes only at a higher speed, so noise around the threshold does not flap it.
    proof: src/features/recording/lib/autoPause.ts#RESUME_HYSTERESIS_FACTOR
  - says: Auto-pause cannot engage before the first movement.
    proof: src/features/recording/lib/autoPause.ts#createAutoPauseDetector
  - says: An auto-pause is dated back to when the stop began.
    proof: src/features/recording/lib/manualPause.ts#evaluateAutoPause
  - says: A pause made by hand is never ended by auto-pause, and turning auto-pause off during one makes it a pause of your own.
    proof: src/features/recording/lib/manualPause.ts#buildAutoPauseDetector
---

Aktywność GPS to lista punktów, z których każdy to pozycja z czasem i zwykle z dokładnością. Ta strona mówi, jak często Veloq o taki punkt prosi, które zachowuje i kiedy postój staje się pauzą.

Większość tego ustawiasz w **{{label recording.settings}}**, w grupach **{{label recording.settingsGps}}** i **{{label recording.settingsAutoPause}}**. Filtr dokładności, opóźnienie automatycznej pauzy i progi prędkości siedzą za jednym wierszem na dole strony, **{{label recording.fineTuning}}**, który pokazuje **{{label recording.fineTuningDefault}}**, dopóki żadnego z nich nie zmienisz.

## Jak często pytany jest telefon

**{{label recording.gpsMode}}** wybiera jedno z trzech ustawień. Każde wskazuje dokładność, z jaką ma pracować usługa lokalizacji telefonu, i jak długo czekać między punktami.

| Ustawienie | Dokładność żądana od telefonu | Czas między punktami |
|---|---|---|
| {{label recording.gpsModes.high}} (domyślne) | Najlepsza, jaką platforma oferuje do nawigacji | {{fact recording.gpsIntervals.high}} s |
| {{label recording.gpsModes.balanced}} | Wysoka | {{fact recording.gpsIntervals.balanced}} s |
| {{label recording.gpsModes.batterySaver}} | Zrównoważona | {{fact recording.gpsIntervals.batterySaver}} s |

Żadne nie filtruje po dystansie, więc telefon dostarcza punkt co interwał, niezależnie od tego, czy się ruszyłeś. Automatyczna pauza i nadzór nad sygnałem potrzebują tych punktów, a filtr dystansu nie wysłałby żadnego, gdy stoisz w miejscu.

## Które punkty są zachowywane

Punkt jest odrzucany, gdy jest:

- **Zbyt niedokładny.** Mniej dokładny niż **{{label recording.accuracyFilter}}**, które do czasu zmiany wynosi {{fact recording.accuracyDefaultMetres}} m. Możesz ustawić od {{fact recording.accuracyBoundsMetres.min}} do {{fact recording.accuracyBoundsMetres.max}} m, co 5 m, albo co 15 stóp, jeśli używasz jednostek imperialnych. <!-- figure: the stepper's step in src/features/recording/screens/RecordingSettingsScreen.tsx, ACCURACY_SCALE, which no constant of the recording code owns --> Punkt bez wartości dokładności jest zachowywany, bo nic nie mówi, że jest niedokładny. Punkt lepszy niż {{fact recording.gpsGoodMetres}} m liczy się jako dobry we wskaźniku sygnału.
- **Datowany przed początkiem aktywności**, czyli pozycja, którą telefon zapamiętał wcześniej albo gdzie indziej.
- **Nie nowszy niż ostatni zachowany punkt.** Nadzór na pierwszym planie i zadanie w tle mogą oba dostarczyć punkt w chwili, gdy aplikacja znika z ekranu, a używany jest tylko nowszy.
- **Zbyt daleko, żeby to była prawda.** Zobacz następną sekcję.

### Strażnik skoków

Skok między dwoma punktami, który oznacza większą prędkość niż pułap, to szum GPS, odbicie od ściany albo pierwszy punkt, który przykleił się do złej ulicy, i jest odrzucany. Pułap zależy od sportu.

| Rodzina sportów | Pułap |
|---|---|
| Kolarstwo i każdy sport, który nie jest bieganiem ani chodzeniem | {{fact recording.teleportMetresPerSecond.cycling}} m/s |
| Bieganie | {{fact recording.teleportMetresPerSecond.running}} m/s |
| Chodzenie | {{fact recording.teleportMetresPerSecond.walking}} m/s |

Jeśli {{fact recording.reanchorFixes}} odrzuconych punktów z rzędu zgadza się ze sobą, to pierwsza pozycja była błędna. Ślad idzie wtedy dalej z nowego miejsca i nie dodaje dystansu na skoku, tak jak przy każdej przerwie.

### Dystans, prędkość i podjazdy

Dystans to suma prostych odcinków między zachowanymi punktami. Prędkość na ekranie to taki odcinek podzielony przez jego czas. Podjazd na kafelku na żywo to średnia z trzech odczytów wysokości, a wznios lub spadek liczy się, gdy przekroczy {{fact recording.elevationGainMetres}} m od ostatniego policzonego poziomu. Ekran przeglądu, zapisane nagranie i wysłany plik używają zamiast tego własnej wartości silnika dla podjazdów, więc kafelek na żywo może pokazywać nieco inaczej niż gotowa jazda.

## Gdy sygnał znika

Veloq pilnuje przerw w punktach.

- **Aktywność, która od początku nie miała żadnego punktu**, pokazuje baner po {{fact recording.gpsWarningSeconds}} s, a po {{fact recording.gpsAlertSeconds}} s baner dostaje przyciski: **{{label recording.gpsAlertStop}}** i jedną akcję, która zajmuje się przyczyną: otwarcie ustawień telefonu, włączenie lokalizacji albo zezwolenie na dokładną lokalizację. Nazywa przyczynę, jeśli ją zna: lokalizacja wyłączona w telefonie albo przyznana tylko przybliżona. Siedzi u góry ekranu nagrywania i nigdy go nie zasłania, więc aktywność zostaje na widoku, a **{{label recording.controls.pause}}** pod ręką. Zamknij go, żeby jechać dalej bez GPS. Gdy zgoda jest przybliżona, ten baner pokazuje się na starcie, a późniejszy nie jest powtarzany.
- **Sygnał utracony później w aktywności** pokazuje baner po {{fact recording.gpsWarningSeconds}} s bez punktu, bez alertu. Baner znika, gdy punkt wraca.

Odmowa uprawnienia do lokalizacji wstrzymuje aktywność. Przy zgodzie przybliżonej każdy punkt jest odrzucany, bo lokalizacja przybliżona jest za gruba, żeby narysować ślad. Android potrafi włączyć lokalizację albo podnieść zgodę z poziomu aplikacji. iOS może tylko otworzyć własne Ustawienia.

## Automatyczna pauza

Automatyczna pauza jest domyślnie włączona i działa tylko dla aktywności GPS. Zatrzymuje zegar, gdy się nie ruszasz, i uruchamia go znowu, gdy ruszasz.

{{diagram auto-pause-decides}}

### Co liczy się jako postój

Prędkość postoju zależy od rodziny sportu. Otwórz **{{label recording.fineTuning}}** i zmień ją w **{{label recording.settingsAutoPauseThreshold}}**, od {{fact recording.autoPauseSpeedBoundsKmh.min}} do {{fact recording.autoPauseSpeedBoundsKmh.max}} km/h.

| Rodzina sportów | Prędkość postoju |
|---|---|
| Kolarstwo | poniżej {{fact recording.autoPauseKmh.cycling}} km/h |
| Bieganie | poniżej {{fact recording.autoPauseKmh.running}} km/h |
| Chodzenie i każdy inny sport | poniżej {{fact recording.autoPauseKmh.walking}} km/h |

Sport, który nie jest kolarstwem ani bieganiem, dostaje najniższą wartość. Ustawiona za wysoko, prędkość postoju wycięłaby prawdziwy ruch ze średniej. Ustawiona za nisko, zostawiłaby tylko dryf.

### Jak długo i jak wznawia

- Prędkość musi zostać poniżej prędkości postoju przez **{{label recording.autoPauseDelay}}**, domyślnie {{fact recording.autoPauseWaitSeconds}} s, które możesz ustawić od {{fact recording.autoPauseWaitBoundsSeconds.min}} do {{fact recording.autoPauseWaitBoundsSeconds.max}} s.
- Nigdy nie włącza się przed twoim pierwszym ruchem. Kolarz, który jeszcze wpina buty na starcie, nie jest wstrzymywany.
- Pauza jest datowana wstecz na moment, w którym stanąłeś, a nie na moment, w którym Veloq to zauważył, więc czekanie nie liczy się do czasu w ruchu.
- Wznawia się, gdy osiągniesz {{fact recording.autoPauseResumeFactor}} razy prędkość postoju. Odstęp między jednym a drugim jest po to, żeby szum prędkości wokół progu nie wstrzymywał i nie wznawiał aktywności w kółko.
- Pauza, którą zrobiłeś sam, nigdy nie jest wznawiana za ciebie. Tylko pauza zrobiona przez automatyczną pauzę kończy się, gdy ruszasz.
- Jeśli wyłączysz automatyczną pauzę, gdy właśnie cię wstrzymała, ta pauza staje się twoja i kończy się, gdy naciśniesz **{{label recording.controls.resume}}**.
