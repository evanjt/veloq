---
title: Curves en beste inspanningen
description: De vermogens- en tempocurves op de pagina Prestaties, en het scherm met beste inspanningen dat je records opsomt.
sidebar:
  order: 6
translatedFrom: 4110aad25a2117ff97ecbb3e82dfff04f3ad9a97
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

Fietsen leidt met watt, hardlopen en zwemmen met tijd. Een rij opent de activiteit die hem zette.

Een record dat nieuw is sinds je voor het laatst keek wordt gemarkeerd: de beker glanst, de periodechip springt eruit en de datum krijgt de recordkleur. Een record is alleen nieuw als nu een andere activiteit hem houdt, die activiteit de telefoon na je laatste bezoek bereikte en zijn cijfer dat verslaat dat je zag. Een record dat uit zijn venster valt, een cijfer dat hoger wordt uitgerekend of een venster dat leeg raakt wordt niet gemarkeerd.

Een experimentele kaart **{{label bestEffortsScreen.climbingBests}}** kan worden aangezet onder experimentele functies. Zie [experimentele functies](../../data/advanced/experimental-features/).

## De details

[Vermogens- en tempocurves](../advanced/power-and-pace-curves/) geeft de fit, de vensters en de dagelijkse eFTP.
