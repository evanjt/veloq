---
title: "Ograniczenia"
description: "Czego nagrywanie nie robi, jakie liczby je ograniczają i gdzie ekran na żywo i zapisana aktywność mogą się różnić."
sidebar:
  order: 5
translatedFrom: 47ad74442a08c6f889e31503aec1a37cf1d8f86d
claims:
  - says: Laps are made by hand, from the Lap button or the Android notification, and a split banner is not a lap.
    proof: src/features/recording/hooks/useKmSplitBannerEffect.ts
  - says: A screen reader reads the notices and the split banner, and Veloq speaks nothing of its own.
    proof: src/features/recording/components/StatusSlot.tsx
  - says: Sensor readings older than a set time are not recorded, and in the file a gap is written as no reading, never as zero.
    proof: src/features/recording/lib/sensorSamples.ts#SENSOR_STALE_MS
  - says: An indoor activity's distance comes only from a running foot pod.
    proof: src/features/recording/stores/RecordingStore.ts
  - says: The wheel readings of a speed and cadence sensor are read and dropped, so only its cadence is recorded.
    proof: src/features/sensors/lib/sensorManager.ts
  - says: Activity uploads go to intervals.icu only.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/ride_uploads.rs#INTERVALS
  - says: A failed upload is tried a set number of times in all with a doubling wait, and the queue looks again at a set interval at rest.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/ride_uploads.rs#MAX_AUTO_RETRIES
  - says: The phone's recording and file are removed once the upload is confirmed and read back.
    proof: modules/veloqrs/rust/veloqrs/src/net/upload_recording/owed.rs
  - says: An import of a workout file is refused above a number of played steps.
    proof: modules/veloqrs/rust/veloqrs/src/fit/workout.rs#MAX_PLAYED
  - says: Warm-up sets stay out of the file and the summary.
    proof: modules/veloqrs/rust/veloqrs/src/strength/summary.rs
  - says: A route to follow comes from the athlete's own saved routes, and a section cannot be followed.
    proof: src/features/recording/hooks/useNearbyRouteOverlay.ts
  - says: Starting from outside the app opens it ready, and Start is still pressed by the athlete.
    proof: src/features/recording/lib/armCountdown.ts
---

To są krawędzie nagrywania w obecnym stanie, spisane po to, żebyś nie szukał czegoś, czego nie ma.

## Czego nie robi

- **Nie mówi.** Nie ma głosowego coachingu. Czytnik ekranu czyta komunikaty, baner podziału oraz początek i koniec odpoczynku, a Veloq sam nie wypowiada niczego.
- **Nie robi okrążeń samo.** Okrążenie pochodzi z przycisku **Lap** albo z powiadomienia na Androidzie. Baner podziału, który pokazuje każdy kilometr lub milę, nie jest okrążeniem i nie trafia do pliku.
- **Nie prowadzi po odcinku.** Można prowadzić tylko po własnych zapisanych trasach.
- **Nie startuje samo spoza aplikacji.** Szybkie akcje ikony, kafelek szybkich ustawień, skrót i przycisk widżetu otwierają Veloq z wybranym sportem, a Start nadal naciskasz ty. Stuknięcie w kieszeni nie nagrywa więc niczego.
- **Nie wysyła nigdzie poza intervals.icu.** Nic nie jest zapisywane do Garmina, Apple Health ani Health Connect.
- **Nie bierze prędkości z czujnika koła.** Czujnik prędkości i kadencji daje kadencję. Jego odczyty z koła są czytane i odrzucane.
- **Nie daje aktywności w pomieszczeniu dystansu**, chyba że czujnik krokowy na bucie (foot pod) go wyśle. Jazda na trenażerze go nie ma.
- **Nie steruje inteligentnym trenażerem**, nie nagrywa odstępów między uderzeniami serca ani tętna na ekranie blokady.
- **Nie ma własnych ćwiczeń** w treningu siłowym, a zapisanego treningu nie da się zmienić ani usunąć na telefonie. Robisz to w połączonej przeglądarce.

## Liczby, które je ograniczają

- Odczyt czujnika starszy niż {{fact recording.sensorStaleSeconds}} s nie jest nagrywany. W pliku przerwa jest zapisana jako brak odczytu, nigdy jako zero.
- Import pliku treningu jest odrzucany powyżej {{fact recording.workoutImportMaxSteps}} odtwarzanych kroków, po rozpisaniu jego powtórzeń.
- Nieudane wysłanie jest próbowane łącznie {{fact recording.uploadRetries}} razy. Czekanie między próbami zaczyna się od {{fact recording.uploadBackoffSeconds}} s, podwaja się z każdą porażką i przestaje rosnąć przy {{fact recording.uploadBackoffCapMinutes}} minutach. W spoczynku kolejka sprawdza ponownie co {{fact recording.uploadRestMinutes}} minut. Potem aktywność czeka na **Upload** w My recordings. Aktywność, którą intervals.icu odrzuci, jest zachowana i mówi o tym.
- Kopia aktywności na telefonie znika po potwierdzeniu wysłania, gdy Veloq odczyta wysłaną aktywność z powrotem. Aktywność zostaje w bibliotece jako zsynchronizowana.

## Gdzie ekran na żywo i zapisana aktywność mogą się różnić

- Podjazd na kafelku na żywo jest liczony odczyt po odczycie. Ekran przeglądu, zapisane nagranie i wysłany plik używają wartości silnika.
- Serie rozgrzewkowe są na ekranie na żywo, ale nie w pliku ani w podsumowaniu.
- Plik treningu siłowego i wysłanie podlegają tym samym zasadom co aktywność.
