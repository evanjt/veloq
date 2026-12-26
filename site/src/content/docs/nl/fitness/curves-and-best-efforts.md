---
title: Curves en beste inspanningen
description: De vermogens- en tempocurves op de pagina Prestaties, en het scherm met beste inspanningen dat je records opsomt.
sidebar:
  order: 6
translatedFrom: c9e55712c7fe8282b2dc43e43b6a3d018476c10e
claims:
  - says: The power curve is best power for each duration, and the pace curve is best time for each distance.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/fitness/curves_local.rs#POWER_DURATIONS
  - says: The FTP line on the power curve is the cycling FTP the Thresholds page shows, from intervals.icu's sport settings or a file, never an estimate.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/fitness/sport_settings.rs#cycling_ftp
  - says: The chart tells you when its curve was worked out on the phone.
    proof: src/features/stats/components/PowerCurveChart.tsx
  - says: The pace chart shows D' and R² beside the model intervals.icu serves.
    proof: src/features/stats/components/PaceCurveChart.tsx
  - says: The best efforts screen lists cycling, running and swimming records at set checkpoints.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/screens/bests.rs#POWER_CHECKPOINTS_S
  - says: A best that is new since you last looked is marked.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/fitness/bests_seen.rs
  - says: A new best shines on its row, and a line under the period chips names the sports with something new.
    proof: src/features/fitness/screens/BestEffortsScreen.tsx
  - says: An activity's page lists the one year and all time bests it holds or held, and a best it gave up says when and why.
    proof: src/features/activity/lib/activityBests.ts
---

De pagina {{label fitnessScreen.places.performance}} beantwoordt "wat is het beste dat ik kan?", voor elke lengte inspanning tegelijk.

{{walk tab-fitness}}

## De curve

Kies een sport en een bereik. De **{{label stats.powerCurve}}** (fietsen) tekent je beste vermogen voor elke duur, van een paar seconden tot een paar uur, langs de onderkant. Korte inspanningen staan links, lange rechts, dus een goede sprinter en een goede tijdrijder hebben lijnen met een andere vorm. Schakel naar watt per kilogram als Veloq je gewicht kent.

Hardlopen heeft op dezelfde manier een **{{label stats.paceCurve}}**, met afstand in plaats van duur, en zwemmen heeft een eigen. Tik op een punt om de activiteit te openen die hem zette.

Twee dingen staan op de curve:

- Een gestippelde **FTP-lijn**, met het label "FTP-instelling". Hij leest de FTP in je intervals.icu-sportinstellingen.
- Een **model**, met kritisch vermogen (CP) en W' (D' voor hardlopen). Dit zijn de modellen van intervals.icu, alleen getoond waar het de curve levert. Veloq past er zelf geen, dus een curve die op je telefoon is uitgerekend toont je besten en geen model.

De grafiek zegt duidelijk wanneer de curve op je telefoon uit je eigen activiteiten is uitgerekend.

**Geschatte FTP** (eFTP) is het cijfer dat intervals.icu leverde, en is leeg zonder.

Voor hardlopen wisselt een schakelaar **hellingscorrectietempo** de curve van intervals.icu in. Veloq rekent er zelf geen uit, dus zonder intervals.icu is er niets te tonen.

## Beste inspanningen

Tik op de beker bovenaan de tab Fitness om **{{label bestEffortsScreen.title}}** te openen.

{{walk fitness-best-efforts}}

Kies een periode (een week tot alle tijd) en je krijgt een kaart per sport:

- **Fietsen:** van 5 seconden tot 2 uur. <!-- figure: the checkpoints of the best efforts screen, a list not a constant -->
- **Hardlopen:** van 400 m tot de marathon, de mijl en de halve marathon inbegrepen. <!-- figure: the checkpoints of the best efforts screen, a list not a constant -->
- **Zwemmen:** van 100 m tot 1500 m. <!-- figure: the checkpoints of the best efforts screen, a list not a constant -->

Fietsen leidt met watt, hardlopen en zwemmen met tijd. Een rij opent de activiteit die hem zette. Een sport die je bibliotheek nooit heeft gehad krijgt geen kaart: een hardloper ziet alleen hardlopen, en fietsen verschijnt zodra een fietsactiviteit vermogen heeft. Een bibliotheek zonder een van beide toont in plaats daarvan één regel.

Een beste die nieuw is sinds je laatste blik, is gemarkeerd: de beker glanst, de periodechip springt eruit, de waarde op zijn rij glanst goud en de datum krijgt de recordkleur. Een schermlezer zegt op die rij «{{label common.newBest}}». Een regel onder de chips luidt «{{label bestEffortsScreen.newSince_other}}» met de sporten die er een hebben, of «{{label bestEffortsScreen.nothingNew}}». Een beste is alleen nieuw als nu een andere activiteit hem houdt, die activiteit hooguit een week vóór je laatste bezoek of later begon en haar cijfer dat van wat je zag verslaat. Oudere geschiedenis die later op de telefoon aankomt, wordt niet gemarkeerd, en een beste die uit zijn venster valt, een hoger uitgerekend cijfer of een venster dat leegloopt, verlaagt het cijfer dat je zag niet.

Een experimentele kaart **{{label bestEffortsScreen.climbingBests}}** kan worden aangezet onder experimentele functies. Zie [experimentele functies](../../data/advanced/experimental-features/).

## Op de activiteit

Een activiteit die een beste van een jaar of aller tijden bezit, of ooit bezat, toont die op zijn eerste pagina onder **{{label activityDetail.bestHeld.title}}**. Elke regel geeft het controlepunt en het cijfer, en dan of de activiteit hem nog bezit. Een beste die hij kwijtraakte zegt op welke dag en waarom: verbeterd, de activiteit verwijderd, zijn gegevensbron veranderd, of de beste viel uit het jaar. Een verbeterde beste noemt de activiteit die hem pakte en opent die. Een beste die al gehouden werd toen Veloq hem voor het eerst zag, claimt geen startdag.

## De details

[Vermogens- en tempocurves](../advanced/power-and-pace-curves/) geeft de fit, de vensters en de dagelijkse eFTP.
