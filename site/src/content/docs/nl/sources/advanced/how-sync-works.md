---
title: Hoe synchroniseren werkt
description: Wat elke bron ophaalt, hoe ver terug, hoe vaak hij opnieuw vraagt en wat hem tegenhoudt.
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

Elke bron brengt zijn gegevens op zijn eigen manier binnen. Geen ervan heeft een eigen server van Veloq nodig: de telefoon vraagt het aan de bron en houdt het antwoord.

## intervals.icu

Een synchronisatie draait op de telefoon en meldt zich via een status die de app leest. Ze bestaat uit stappen, en elke stap staat op zichzelf: faalt één verzoek, dan slaan de andere nog steeds op wat ze kregen. Een weigering van je aanmelding beëindigt de run, want geen enkele latere stap zou nog lukken.

De activiteitenstap haalt standaard de laatste {{fact sync.activityDays}} dagen op, en een vraag naar een ouder bereik verbreedt het venster. Welzijn komt in verzoeken van {{fact sync.wellnessDays}} dagen en gaat terug tot je oudste opgeslagen activiteit.

De agendastap leest bij elke synchronisatie {{fact sync.calendarDaysBack}} dagen terug en {{fact sync.calendarDaysOn}} dagen vooruit volledig, zodat een koppeling of wijziging op intervals.icu de telefoon bereikt. Eén keer per dag, of wanneer je de agenda ververst, vindt een lichtere index van de hele agenda gebeurtenissen buiten dat venster. Een verdwenen gebeurtenis blijft bewaard en wordt niet meer vooruit getekend. Staat **{{label planExchange.switch}}** aan, dan verstuurt een ronde daarna wat openstaat en leest terug wat er veranderd is. Zie [plannen uitwisselen](../../exchanging-plans/).

De vijf nieuwste activiteiten worden als eerste klaargemaakt, met hun detail, hun track en hun intervallen. Zo open je ze zonder netwerk zodra het eerste scherm verschijnt.

### Wanneer een synchronisatie wacht

- Zonder netwerk wordt er niets verstuurd. Zodra de verbinding terugkomt, wordt er opnieuw gevraagd.
- Na een weigering van de dienst wacht de synchronisatie op de afkoeltijd.
- Heeft een synchronisatie haar eigen aantal verzoeken opgebruikt, dan start een herstart haar niet eerder, want ze zou op dezelfde plek stoppen. Omlaag trekken om te verversen start haar wel.
- Een inhoud waarvan de dienst zegt dat ze niet bestaat, met een 404 of 410, wordt één keer per keer dat de app start opgevraagd, niet bij elke synchronisatie.

## Garmin

Een Garmin-sleutel haalt activiteiten in rondes op naar de telefoon. Een ronde vraagt om de activiteiten sinds de dag waar ze het laatst tot had gelezen, en kijkt {{fact garmin.overlapDays}} dagen verder terug, omdat een activiteit dagen na afloop kan worden geüpload. Een activiteit die de telefoon al heeft, wordt niet opnieuw gedownload.

De eerste ronde leest {{fact garmin.firstWindowDays}} dagen. Daarachter loopt een aanvulling een maand per keer terug naar je oudste activiteit. Ze onthoudt de maand die klaar is. Wordt de app gestopt, dan begint de volgende ronde bij de volgende maand, en een maand die half af was wordt opnieuw gelezen, waarbij de al opgeslagen activiteiten worden overgeslagen.

Een activiteit die in de Garmin-app is ingetypt heeft geen bestand om te downloaden. Ze wordt dus opgeslagen vanuit het item dat Garmin ervoor toont: naam, sport, start, duur en afstand. Elke ronde leest ook de naam en sport die Garmin toont voor de activiteiten die je van Garmin hebt, en volgt een nieuwe naam of een andere sport die daar is gekozen, behalve een naam of sport die je in Veloq hebt aangepast. Een activiteit die op Garmin is verwijderd blijft in de bibliotheek, want een ronde verwijdert nooit iets omdat het in een lijst ontbreekt. Een wijziging aan een activiteit die ouder is dan het aantal dagen dat een ronde leest, wordt niet gevolgd.

Een ronde stopt als vijf downloads achter elkaar mislukken, want dan antwoordt Garmin met fouten. Een activiteit waarvan het origineel nooit downloadt of nooit te lezen is, wordt in latere rondes opnieuw geprobeerd en na {{fact garmin.skipsToGiveUp}} opgegeven. Weigert Garmin een verzoek, dan wacht de ronde de pauze uit en gaat door.

Staat **{{label experimental.garminBackgroundCheck.title}}** aan, zijn meldingen aan en heb je een Garmin-sleutel, dan draait een achtergrondwekker een lichtere controle in plaats van een ronde. Die leest alleen Garmins laatste lokale dagen, downloadt het origineel van elke activiteit die de bibliotheek mist en nog nieuws is, slaat het op en meldt het. Ze loopt geen aanvulling, vraagt geen welzijn en verschuift niets: niet de bijhouder, niet de cursor van de aanvulling en niet het aantal mislukte rondes van een activiteit. De volgende volledige ronde vindt dus dezelfde activiteiten al binnen en gaat verder waar ze was. Een controle die Garmins pauze tegenkomt, verstuurt niets.

Welzijn komt van Garmin, welke andere bron de bibliotheek ook bedient. Elke ronde vraagt de laatste {{fact garmin.wellnessTrailingDays}} dagen opnieuw, omdat Garmin de HRV en slaap van een nacht pas de ochtend erna invult. Elke ronde gaat ook een jaar verder terug, tot twee jaar achter elkaar leeg antwoordt of de dag van je oudste activiteit is bereikt. Welke bron een dag toont, wordt apart bepaald, in [welk cijfer wint](../which-figure-wins/).

## Geïmporteerde bestanden

Een bestand heeft geen bron stroomopwaarts, dus er valt niets te synchroniseren: een bestand wordt opgeslagen als je het importeert.

## Opnames die naar buiten gaan

Een activiteit die je opneemt kan naar intervals.icu worden gestuurd. Ze komt in een wachtrij, en een mislukte upload wordt vanzelf opnieuw geprobeerd. De wachttijd verdubbelt na elke poging vanaf een basis van {{fact uploads.firstRetrySeconds}} seconden en is begrensd op {{fact uploads.longestWaitMinutes}} minuten. Na {{fact uploads.automaticRetries}} automatische pogingen wordt hij als mislukt geparkeerd en wacht hij op jou. Een mislukte upload verliest de opname nooit.

## Een bron verwijderen

Een bron verwijderen stopt zijn toevoegingen. Wat hij bracht wordt niet gewist: de activiteiten en cijfers blijven in de bibliotheek, en als je de bron weer toevoegt, gebruikt hij dezelfde rij. Ook zijn laatste drempels, gewicht en profielgegevens blijven bewaard. Ze antwoorden alleen als geen verbonden bron en geen welzijnsdag het cijfer geeft, en als je de bron weer toevoegt, staan ze weer vooraan.
