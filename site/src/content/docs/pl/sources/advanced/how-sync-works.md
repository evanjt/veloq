---
title: "Jak działa synchronizacja"
description: "Co pobiera każde źródło, jak daleko wstecz, jak często pyta ponownie i co je zatrzymuje."
sidebar:
  order: 2
translatedFrom: cb6dcabe7bee9e606a2781807bbced5aa6d26ea7
claims:
  - says: The calendar step reads a window around today in full on every sync and an index of the whole calendar once a day.
    proof: modules/veloqrs/rust/veloqrs/src/net/sync/calendar.rs#CALENDAR_DAYS_ON
  - says: The intervals.icu sync pulls a window of activities that starts at the default range, and an ask for an older window widens it.
    proof: modules/veloqrs/rust/veloqrs/src/net/sync/steps.rs#ACTIVITY_DAYS
  - says: Wellness is asked in requests of one length, back to the oldest stored activity.
    proof: modules/veloqrs/rust/veloqrs/src/net/sync/steps.rs#WELLNESS_DAYS
  - says: The five newest activities are made ready first, with their detail, tracks and intervals, so they open with no network.
    proof: modules/veloqrs/rust/veloqrs/src/net/sync/windows.rs#ready_newest_activities
  - says: Each sync step is independent, so one failing endpoint does not cost the others their data, and a 401 ends the whole run.
    proof: modules/veloqrs/rust/veloqrs/src/net/sync/steps.rs#perform_sync_from
  - says: An offline device sends nothing, and a refusal's cooldown defers the sync until it lifts.
    proof: modules/veloqrs/rust/veloqrs/src/net/sync/manager.rs#sync_hold
  - says: A pull to refresh may start a sync that is otherwise waiting out its own spent allowance, but not one waiting out a refusal's cooldown.
    proof: modules/veloqrs/rust/veloqrs/src/net/sync/manager.rs#sync_hold
  - says: A body the server answers 404 or 410 for is not asked for again until the app next starts.
    proof: modules/veloqrs/rust/veloqrs/src/net/sync/windows.rs#KNOWN_ABSENT_BODIES
  - says: Garmin is asked for the activities since a stored day, looking back over an overlap, and downloads only the originals the device does not already hold.
    proof: modules/veloqrs/rust/veloqrs/src/net/garmin/pull.rs#OVERLAP_DAYS
  - says: A Garmin backfill walks back a month at a time to the oldest activity and keeps the month it has finished, so a stop resumes at the next one.
    proof: modules/veloqrs/rust/veloqrs/src/net/garmin/pull.rs#CURSOR
  - says: Every pass asks Garmin for wellness from the trailing week, or from the newest day a pass stored a figure for when that is further back, reaching no more than a year back. A gap left by time away is asked for on the next pass.
    proof: modules/veloqrs/rust/veloqrs/src/net/garmin/pull.rs#WELLNESS_WATERMARK
  - says: Garmin wellness is also walked a year further back each pass until two years in a row answer empty or the oldest activity's day is reached.
    proof: modules/veloqrs/rust/veloqrs/src/net/garmin/pull.rs#WELLNESS_EMPTY_YEARS_TO_STOP
  - says: A background check lists only Garmin's last local days, downloads and announces the activities the library lacks, and moves no watermark, cursor or failure count.
    proof: modules/veloqrs/rust/veloqrs/src/net/garmin/pull.rs#LIGHT_CHECK_DAYS
  - says: An activity typed in on Garmin has no file, so it is stored from its list entry without a download, and a held Garmin activity takes the name and sport Garmin lists for it unless you edited them in Veloq. A deletion on Garmin is not followed.
    proof: modules/veloqrs/rust/veloqrs/src/net/garmin/ingest.rs#follow_listed_into
  - says: A Garmin pass stops after five downloads in a row fail.
    proof: modules/veloqrs/rust/veloqrs/src/net/garmin/pull.rs#FAILURES_TO_STOP
  - says: Garmin's own pace and refusals are kept by one lane, and a refusal makes the pass wait the hold out and go on.
    proof: modules/veloqrs/rust/veloqrs/src/net/garmin/pull.rs#WAIT_STEP
  - says: A recording is queued for upload to intervals.icu, retried automatically with a doubling wait that has a cap, then parked as failed and kept.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/ride_uploads.rs#MAX_AUTO_RETRIES
  - says: Removing a source disables it and stamps it, and the activities and figures it brought stay.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/library/sources.rs
---

Każde źródło wprowadza dane po swojemu. Żadne nie potrzebuje własnego serwera Veloq: telefon pyta źródło i zachowuje odpowiedź.

## intervals.icu

Synchronizacja działa na telefonie i zgłasza się przez status, który czyta aplikacja. Ma kroki i każdy jest niezależny: jeśli jedno żądanie zawiedzie, pozostałe nadal zapiszą to, co dostały. Odmowa twojego logowania kończy cały przebieg, bo żaden późniejszy krok nie mógłby się udać.

Krok aktywności domyślnie pobiera ostatnie {{fact sync.activityDays}} dni, a prośba o starszy zakres poszerza okno. Samopoczucie przychodzi w żądaniach po {{fact sync.wellnessDays}} dni i sięga tak daleko wstecz, jak twoja najstarsza zapisana aktywność.

Krok kalendarza czyta {{fact sync.calendarDaysBack}} dni wstecz i {{fact sync.calendarDaysOn}} dni do przodu w całości przy każdej synchronizacji, więc parowanie albo edycja zrobiona w intervals.icu dociera na telefon. Raz dziennie, albo gdy odświeżysz kalendarz, lżejszy indeks całego kalendarza znajduje wydarzenia poza tym oknem. Wydarzenie, które zniknęło, jest zachowane i nie jest już rysowane w przyszłości. Z włączonym **{{label planExchange.switch}}** przebieg wysyła potem to, co jest należne, i czyta z powrotem, co się zmieniło. Zobacz [wymianę planów](../../exchanging-plans/).

Pięć najnowszych aktywności jest przygotowywane jako pierwsze, razem ze szczegółami, śladem i interwałami, więc możesz otworzyć każdą z nich bez sieci, gdy tylko pojawi się pierwszy ekran.

### Kiedy synchronizacja czeka

- Bez sieci nic nie jest wysyłane. Ponowne zapytanie wywołuje powrót połączenia.
- Po odmowie ze strony usługi synchronizacja czeka na koniec jej czasu odpoczynku.
- Gdy synchronizacja wykorzystała własny limit żądań, restart nie uruchomi jej wcześniej, bo zatrzymałaby się w tym samym miejscu. Pociągnięcie, żeby odświeżyć, ją uruchamia.
- Treść, o której usługa mówi, że nie istnieje (404 lub 410), jest pobierana raz przy każdym uruchomieniu aplikacji, a nie przy każdej synchronizacji.

## Garmin

Klucz Garmina pobiera aktywności na telefon w przebiegach. Przebieg prosi o aktywności od dnia, do którego ostatnio je wylistował, i zagląda o {{fact garmin.overlapDays}} dni głębiej wstecz, bo aktywność może zostać wysłana dni po tym, jak się odbyła. Aktywność, którą telefon już ma, nie jest pobierana ponownie.

Pierwszy przebieg wylistowuje {{fact garmin.firstWindowDays}} dni. Za nim uzupełnianie cofa się miesiąc po miesiącu do twojej najstarszej aktywności. Zapamiętuje miesiąc, który skończyło, więc jeśli aplikacja zostanie zatrzymana, następny przebieg zaczyna od kolejnego miesiąca, a miesiąc w połowie jest listowany ponownie z pominięciem zapisanych już aktywności.

Aktywność wpisana ręcznie w aplikacji Garmina nie ma pliku do pobrania, więc jest zapisywana z wpisu, który Garmin dla niej listuje: nazwa, sport, początek, czas trwania i dystans. Każdy przebieg czyta też nazwę i sport, które Garmin listuje dla aktywności pochodzących od Garmina, i podąża za zmianą nazwy lub sportu zrobioną tam, z wyjątkiem nazwy albo sportu, które edytowałeś w Veloq. Aktywność usunięta w Garminie zostaje w bibliotece, bo przebieg nigdy niczego nie usuwa za to, że brakuje tego na liście, a zmiana aktywności starszej niż dni listowane przez przebieg nie jest śledzona.

Przebieg zatrzymuje się, gdy pięć pobrań z rzędu zawiedzie, bo Garmin odpowiada wtedy błędami. Aktywność, której oryginał nigdy się nie pobiera albo nie dekoduje, jest próbowana ponownie w kolejnych przebiegach i porzucana po {{fact garmin.skipsToGiveUp}}. Gdy Garmin odmawia żądania, przebieg czeka, aż blokada minie, i idzie dalej.

Przy włączonym **{{label experimental.garminBackgroundCheck.title}}**, włączonych powiadomieniach i posiadanym kluczu Garmina wybudzenie w tle uruchamia lżejsze sprawdzenie zamiast przebiegu. Listuje tylko ostatnie lokalne dni Garmina, pobiera oryginał każdej aktywności, której brakuje w bibliotece i która wciąż jest nowością, zapisuje ją i ogłasza. Nie robi uzupełniania, nie prosi o samopoczucie i nie rusza ani znacznika, ani kursora uzupełniania, ani licznika nieudanych przebiegów aktywności, więc następny pełny przebieg zastaje te same aktywności jako już posiadane i idzie dalej od miejsca, w którym był. Sprawdzenie, które trafi na blokadę Garmina, nic nie wysyła.

Samopoczucie pochodzi z Garmina, niezależnie od tego, które inne źródło obsługuje bibliotekę. Każdy przebieg ponownie prosi o ostatnie {{fact garmin.wellnessTrailingDays}} dni, bo Garmin uzupełnia HRV i sen danej nocy dopiero następnego ranka. Każdy przebieg cofa się też o kolejny rok, aż dwa lata z rzędu odpowiedzą pustką albo zostanie osiągnięty dzień twojej najstarszej aktywności. To, które źródło pokazuje dany dzień, rozstrzyga się osobno, w [która liczba wygrywa](../which-figure-wins/).

## Zaimportowane pliki

Plik nie ma źródła nadrzędnego, więc nie ma czego synchronizować: plik jest zapisywany w chwili importu.

## Nagrania wychodzące

Aktywność, którą nagrasz, można wysłać do intervals.icu. Jest kolejkowana, a nieudane wysyłanie samo próbuje ponownie. Czas oczekiwania podwaja się po każdej próbie, zaczynając od {{fact uploads.firstRetrySeconds}} sekund, i jest ograniczony do {{fact uploads.longestWaitMinutes}} minut. Po {{fact uploads.automaticRetries}} automatycznych próbach wysyłanie jest odkładane jako nieudane i czeka na ciebie. Nieudane wysyłanie nigdy nie gubi nagrania.

## Usuwanie źródła

Usunięcie źródła powstrzymuje je przed dodawaniem czegokolwiek. Nie kasuje tego, co przyniosło: aktywności i liczby zostają w bibliotece, a ponowne dodanie źródła używa tego samego wiersza. Jego ostatnie progi, waga i dane profilu też zostają zapisane i odpowiadają tylko wtedy, gdy żadne połączone źródło ani żaden dzień samopoczucia nie podaje danej liczby. Po ponownym dodaniu źródła wracają na pierwsze miejsce.
