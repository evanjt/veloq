---
title: Tærskler og zoner
description: Hvilken FTP, hvilke pulsværdier og hvilke tempoer Veloq bedømmer en aktivitet mod, hvor hver kommer fra, og hvor zonekanterne ligger.
sidebar:
  order: 4
translatedFrom: dd31a0905cee8788e40d40344ee4ecfa5ad7a8fc
claims:
  - says: A threshold is read for the day of the activity.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/fitness/sport_settings.rs#thresholds_for
  - says: The library's sources are tried in order, then the newest wellness day for resting heart rate and weight. A figure none of them gives is blank, never estimated.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/fitness/sport_settings.rs#thresholds_for
  - says: The default source order is intervals.icu, Garmin, files, the phone, Health Connect and Apple Health, and your wellness connector order comes first when you set one.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/wellness_order.rs#threshold_order
  - says: An activity's heart rate zones fall back to an assumed maximum when no source carries one.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/screens/zones.rs#DEFAULT_MAX_HR
  - says: Zone edges are the sport settings', else the defaults.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/fitness/zone_settings.rs#zone_bounds
  - says: The default power zones are percentages of FTP, with an open top zone.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/fitness/zone_settings.rs#DEFAULT_POWER_ZONE_PERCENTS
  - says: The default pace zones are percentages of threshold speed, with an open top zone.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/fitness/zone_settings.rs#DEFAULT_PACE_ZONE_PERCENTS
  - says: The default heart rate zones are fractions of maximum heart rate.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/screens/zones.rs#DEFAULT_HR_ZONE_UPPER_FRACTIONS
---

Veloq bedømmer en aktivitet mod tærskler: din FTP for effekt, din tærskelpuls og maksimalpuls for puls, dit tærsklentempo for tempo. Denne side siger, hvilket tal den tager, og hvordan zonerne skæres ud fra det.

Tallene kommer fra dine kilder. Du ser dem under {{label settings.groupCollects}} i Indstillinger på **{{label thresholds.title}}**. Skærmen er skrivebeskyttet. For at ændre en værdi skal du ændre den ved dens kilde.

{{walk settings-thresholds}}

## Hvilket tal bruges

Et tal læses for aktivitetens dag, ikke for i dag. For én aktivitet og ét tal tager Veloq det første af disse, som har ét:

1. Bibliotekets kilder, i rækkefølge. Standardrækkefølgen er intervals.icu, Garmin, importerede filer, telefonen, Health Connect og Apple Health. Hvis du har sat en rækkefølge for wellnessconnectorer, [kommer den først](../../../sources/advanced/which-figure-wins/).
2. Den nyeste wellnessdag, for hvilepuls og vægt.

intervals.icu daterer din FTP, tærskelpuls og maksimalpuls efter de aktiviteter, den har scoret. For en dag mellem to af dem giver den tallet fra den nyere, der ligger på eller før den dag. Fra dens nyeste og frem giver den dine sportsindstillinger. For en dag før den første af dem svarer det tal, en anden kilde havde givet på det tidspunkt, først, så en ældre aktivitet fra Garmin eller en fil bedømmes mod den FTP, den blev kørt ved, ikke den nuværende.

Når ingen af disse har ét, er tallet tomt. Veloq estimerer ikke en tærskel ud fra dine aktiviteter, så et tal, ingen kilde giver, udfyldes aldrig.

Pulszoner på en aktivitet uden en maksimalpuls fra nogen steder antager {{fact thresholds.assumedMaxHr}} slag i minuttet, og kortet siger, at den gjorde det.

### Hvor hver værdi vises

Hver række på skærmen giver værdien og den kilde, der svarede. Når mere end én kilde giver en værdi, står de andre ved siden af den første. Et tal, ingen kilde giver, viser ingen værdi.

## Zonerne

Zonekanterne kommer fra sportsindstillingerne i intervals.icu, og hvor ingen er sat, fra disse standarder.

| Zoner      | Øvre kanter                       | Som andel af       |
| ---------- | --------------------------------- | ------------------ |
| Effekt     | {{fact zones.power}}, så åben     | FTP                |
| Puls       | {{fact zones.heartRate}}          | Maksimalpuls       |
| Tempo      | {{fact zones.pace}}, så åben      | Tærskelfart        |
