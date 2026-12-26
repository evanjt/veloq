---
title: Tærskler og profil
description: Hvor din FTP, dine pulsværdier og zoner kommer fra, hvis tal der tæller, og hvad der vises, når ingen har givet et.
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

Dine aktiviteter bliver målt mod dine tærskler: den effekt, puls eller det tempo, du kan holde i cirka en time. Rammer du dem nogenlunde, giver belastning, zoner og form mening.

Veloq henter dem fra dine kilder. Du taster dem ikke ind i Veloq. Åbn **{{label thresholds.title}}** fra Indstillinger, under **{{label settings.groupCollects}}**, for at se hver værdi og hvor den kom fra. Du kan også komme dertil fra et tomt tærskelkort på Trends og fra noten på en aktivitets pulszoner, der beder om din maksimalpuls.

{{walk settings-thresholds}}

Åbn **{{label thresholds.changes.title}}** øverst på siden for at se en dateret liste over hver ændring af din FTP, tærskelpuls, maksimalpuls og tærsktempo, grupperet efter sport og med de nyeste først. En ændring åbner den aktivitet, der først bar den. Når nogle aktiviteter ikke er hentet, siger listen, at tidligere ændringer kan mangle.

Den første aktivitet, der er målt mod en ændret FTP, tærskelpuls eller maksimalpuls, siger det under **{{label activity.places.changes.scored.title}}** i arket **{{label activity.places.title}}**. Den giver tallet og det foregående og intet mere.

## Hvad der står på den

- **{{label thresholds.profileHeading}}:** navn, køn, fødselsdato, vægt og hvilepuls.
- **Fitness- og trætheds-dage** fra intervals.icu, hvor den har dem. [Sådan læser du fitness, træthed og form](../fitness-fatigue-and-form/) fortæller, hvad de gør.
- **For cykling, løb og svømning:** FTP, tærskelpuls, maksimalpuls og tærsktempo.
- **Zonegrænser** for effekt, puls og tempo.

Hver række viser sin værdi med en linje under, der navngiver kilden, for eksempel {{label thresholds.profileSource.intervals}}. En værdi, som en anden kilde også giver, står ved siden af den første.

## Sådan ændrer du en værdi

Ret den ved kilden, for eksempel intervals.icu eller Garmin. Veloq læser det nye tal ved næste synkronisering.

## Hvis tal der tæller

For en aktivitet på en given dag tager Veloq det første af disse, den har:

1. En kilde, i rækkefølge: intervals.icu, Garmin, aktivitetsfiler, telefonen, Health Connect, Apple Health. [Hvilket tal vinder](../../sources/advanced/which-figure-wins/) fortæller, hvordan du ændrer rækkefølgen.
2. For hvilepuls og vægt den nyeste velværedag.

## Når ingen har givet et

Hvis ingen af dem har det, er tallet blankt. Veloq estimerer ikke en tærskel ud fra dine aktiviteter. En række uden tal viser hverken værdi eller kildelinje.

Det, en tærskel giver, er tid i zoner: en aktivitets tid i hver zone bliver talt op mod de zoner, der er skåret ud fra den. Belastning kommer ikke fra en tærskel. Den er intervals.icu's, så en aktivitet, som intervals.icu ikke har, viser ingen belastning frem for en gættet.

## Zoner

Zoner er som standard skåret ud fra dine tærskler: effekt fra din FTP, puls fra din maksimalpuls, tempo fra dit tærsktempo. Zonegrænserne kommer fra sportsindstillingerne i intervals.icu. Hvor der ikke er sat nogen, bruger Veloq sine standarder. En aktivitet, der allerede bærer intervals.icu's zoner, beholder dem.

[Tærskler og zoner](../advanced/thresholds-and-zones/) giver standardgrænserne og rækkefølgen i fuldt omfang.
