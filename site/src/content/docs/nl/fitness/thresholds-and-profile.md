---
title: Drempels en profiel
description: Waar je FTP, hartslagen en zones vandaan komen, van wie het cijfer telt en wat er staat als niemand er een gaf.
sidebar:
  order: 7
translatedFrom: 4c595938091e3d8244fb5544c01a945bff95b278
claims:
  - says: A threshold is read for the day of the activity.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/fitness/sport_settings.rs#thresholds_for
  - says: A figure no source gives is blank, never estimated.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/fitness/sport_settings.rs#thresholds_for
  - says: Zone edges are the sport settings', else the defaults.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/fitness/zone_settings.rs#zone_bounds
  - says: The Thresholds and profile screen is a row in Settings.
    proof: src/features/settings/screens/SettingsTabScreen.tsx
  - says: An activity's time in each zone is counted against the zones cut from the thresholds.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/fitness/ride_metrics.rs#settle_zone_times
---

Je activiteiten worden gescoord tegen je drempels: het vermogen, de hartslag of het tempo dat je ongeveer een uur kunt volhouden. Krijg je ze ongeveer goed, dan betekenen je belasting, zones en vorm iets.

Veloq neemt deze uit je bronnen. Je typt ze niet in Veloq. Open **{{label thresholds.title}}** vanuit Instellingen, onder **{{label settings.groupCollects}}**, om elke waarde te zien en waar hij vandaan kwam. Je kunt er ook komen vanaf een lege drempelkaart bij Trends, en vanaf de opmerking bij de hartslagzones van een activiteit die om je maximum vraagt.

{{walk settings-thresholds}}

Open bovenaan de pagina **{{label thresholds.changes.title}}** voor een gedateerde lijst van elke wijziging van je FTP, drempelhartslag, maximale hartslag en drempeltempo, per sport gegroepeerd en met de nieuwste eerst. Een wijziging opent de activiteit die hem als eerste droeg. Als sommige activiteiten niet zijn gedownload, zegt de lijst dat eerdere wijzigingen kunnen ontbreken.

De eerste activiteit die wordt gescoord tegen een gewijzigde FTP, drempelhartslag of maximale hartslag zegt dat onder **{{label activity.places.changes.scored.title}}** in zijn blad **{{label activity.places.title}}**. Het geeft het cijfer en het cijfer ervoor, en verder niets.

## Wat erop staat

- **{{label thresholds.profileHeading}}:** naam, geslacht, geboortedatum, gewicht en rusthartslag.
- **Fitness- en vermoeidheidsdagen,** van intervals.icu waar het ze heeft. [Fitness, vermoeidheid en vorm lezen](../fitness-fatigue-and-form/) zegt wat ze doen.
- **Voor fietsen, hardlopen en zwemmen:** FTP, drempelhartslag, maximale hartslag en drempeltempo.
- **Zonegrenzen** voor vermogen, hartslag en tempo.

Elke rij toont zijn waarde, met een regel eronder die de bron noemt, zoals {{label thresholds.profileSource.intervals}}. Een waarde die een andere bron ook geeft staat naast de eerste vermeld.

## Een waarde wijzigen

Wijzig hem bij zijn bron, zoals intervals.icu of Garmin. Veloq leest het nieuwe cijfer bij de volgende synchronisatie.

## Van wie het cijfer telt

Voor een activiteit op een bepaalde dag neemt Veloq de eerste hiervan die hij heeft:

1. Een bron, in volgorde: intervals.icu, Garmin, activiteitenbestanden, de telefoon, Health Connect, Apple Health. [Welk cijfer wint](../../sources/advanced/which-figure-wins/) zegt hoe je de volgorde wijzigt.
2. Voor rusthartslag en gewicht, de nieuwste welzijnsdag.

## Als niemand er een gaf

Zonder een hiervan is het cijfer leeg. Veloq schat geen drempel uit je activiteiten. Een rij zonder cijfer toont geen waarde en geen bronregel. Een activiteit die het cijfer nodig heeft toont geen belasting, geen geraden.

## Zones

Zones worden standaard uit je drempels gesneden: vermogen uit je FTP, hartslag uit je maximum, tempo uit je drempel. De zonegrenzen komen uit de sportinstellingen in intervals.icu. Waar er geen zijn ingesteld gebruikt Veloq zijn standaarden. Een activiteit die al de zones van intervals.icu draagt houdt ze.

[Drempels en zones](../advanced/thresholds-and-zones/) geeft de standaardgrenzen en de volgorde volledig.
