---
title: Sådan virker synkronisering
description: Hvad hver kilde henter, hvor langt tilbage, hvor ofte den spørger igen, og hvad der stopper den.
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

Hver kilde henter sine data på sin egen måde. Ingen af dem har brug for en server, der tilhører Veloq: telefonen spørger kilden og beholder svaret.

## intervals.icu

En synkronisering kører på telefonen og melder sig gennem en status, appen læser. Den har trin, og hvert er uafhængigt: hvis én forespørgsel mislykkes, gemmer de andre stadig det, de fik. En afvisning af dit login afslutter kørslen, da intet senere trin kunne lykkes.

Aktivitetstrinnet henter som standard de seneste {{fact sync.activityDays}} dage, og et ønske om et ældre interval udvider vinduet. Wellness kommer i forespørgsler på {{fact sync.wellnessDays}} dage og går tilbage til din ældste gemte aktivitet.

Kalendertrinnet læser {{fact sync.calendarDaysBack}} dage tilbage og {{fact sync.calendarDaysOn}} dage frem i fuldt omfang ved hver synkronisering, så en parring eller en redigering på intervals.icu når telefonen. Én gang om dagen, eller når du opdaterer kalenderen, finder et lettere indeks over hele kalenderen begivenheder uden for det vindue. En begivenhed, der er væk, bliver beholdt og tegnes ikke længere frem. Med **{{label planExchange.switch}}** slået til sender en runde så det, der skyldes, og læser tilbage, hvad der er ændret. Se [udveksling af planer](../../exchanging-plans/).

De fem nyeste aktiviteter gøres klar først, med deres detaljer, deres spor og deres intervaller, så du kan åbne enhver af dem uden netværk, i det øjeblik den første skærm vises.

### Når en synkronisering venter

- Uden netværk sendes intet. Det er forbindelsens tilbagevenden, der spørger igen.
- Efter en afvisning fra tjenesten venter synkroniseringen på sin afkøling.
- Når en synkronisering har brugt sin egen kvote af forespørgsler, starter en genstart den ikke tidligere, for den ville stoppe på det samme sted. Et træk for at opdatere starter den.
- Et indhold, tjenesten siger ikke findes, med en 404 eller 410, spørges der efter én gang, hver gang appen starter, ikke ved hver synkronisering.

## Garmin

En Garmin-nøgle henter aktiviteter ind på telefonen i omgange. En omgang beder om aktiviteterne siden den dag, den sidst listede til, og ser {{fact garmin.overlapDays}} dage længere tilbage, fordi en aktivitet kan blive uploadet dage efter, den blev lavet. En aktivitet, telefonen allerede har, hentes ikke igen.

Den første omgang lister {{fact garmin.firstWindowDays}} dage. Bag den går en efterfyldning tilbage en måned ad gangen til din ældste aktivitet. Den husker den måned, den er færdig med, så hvis appen stoppes, starter næste omgang ved næste måned, og en måned, der var halvvejs, listes igen, med dens gemte aktiviteter sprunget over.

En aktivitet, der er skrevet ind i Garmins app, har ingen fil at hente, så den gemmes ud fra den post, Garmin lister for den: dens navn, sport, start, varighed og distance. Hver omgang læser også det navn og den sport, Garmin lister for de aktiviteter, den har fra Garmin, og følger en omdøbning eller et skifte af sport, der er lavet dér, undtagen for et navn eller en sport, du har redigeret i Veloq. En aktivitet slettet på Garmin bliver i biblioteket, da en omgang aldrig fjerner en for at mangle på en liste, og en ændring af en aktivitet, der er ældre end de dage, en omgang lister, følges ikke.

En omgang stopper, når fem hentninger i træk mislykkes, da Garmin så svarer med fejl. En aktivitet, hvis original aldrig hentes eller aldrig afkodes, prøves igen i senere omgange og opgives efter {{fact garmin.skipsToGiveUp}}. Når Garmin afviser en forespørgsel, venter omgangen holdet ud og går videre.

Med **{{label experimental.garminBackgroundCheck.title}}** slået til, notifikationer slået til og en Garmin-nøgle ved hånden kører en baggrundsvækning et lettere tjek i stedet for en omgang. Den lister kun Garmins seneste lokale dage, henter originalen af hver aktivitet, biblioteket mangler, og som stadig er nyt, gemmer den og melder den. Den går ingen efterfyldning, beder ikke om wellness og flytter hverken vandmærket, efterfyldningens markør eller en aktivitets tal for mislykkede omgange, så den næste fulde omgang finder de samme aktiviteter i hus og fortsætter, hvor den var. Et tjek, der møder Garmins hold, sender ingenting.

Wellness kommer fra Garmin, uanset hvilken anden kilde der betjener biblioteket. Hver omgang beder igen om de seneste {{fact garmin.wellnessTrailingDays}} dage, fordi Garmin udfylder en nats HRV og søvn morgenen efter. Hver omgang går også et år længere tilbage, indtil to år i træk svarer tomt, eller dagen for din ældste aktivitet er nået. Hvilken kilde en dag viser, afgøres separat, i [hvilket tal vinder](../which-figure-wins/).

## Importerede filer

En fil har ingen opstrøm, så der er intet at synkronisere: en fil gemmes, når du importerer den.

## Optagelser på vej ud

En aktivitet, du optager, kan sendes til intervals.icu. Den sættes i kø, og en mislykket upload prøves igen af sig selv. Ventetiden fordobles efter hvert forsøg fra en base på {{fact uploads.firstRetrySeconds}} sekunder og er begrænset til {{fact uploads.longestWaitMinutes}} minutter. Efter {{fact uploads.automaticRetries}} automatiske forsøg parkeres den som mislykket og venter på dig. En mislykket upload mister aldrig optagelsen.

## At fjerne en kilde

At fjerne en kilde stopper den i at lægge noget til. Den sletter ikke, hvad den bragte: aktiviteterne og tallene bliver i biblioteket, og at tilføje kilden igen bruger den samme række. Dens sidste tærskler, vægt og profiloplysninger bliver også gemt og svarer kun, når ingen tilsluttet kilde og ingen wellnessdag giver tallet. At tilføje kilden igen sætter dem tilbage på førstepladsen.
