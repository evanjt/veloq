---
title: Søvn og velvære
description: Hvor din HRV, hvilepuls, søvn, vægt, skridt og Garmin-tal kommer fra, hvordan trendlinjerne udjævnes, og hvordan du vælger en kilde.
sidebar:
  order: 5
translatedFrom: a5a39684936f3d5857434f4f8e4d22ab82a533f0
claims:
  - says: The wellness card charts five measures, HRV, resting heart rate, sleep, sleep score and weight.
    proof: src/features/wellness/components/WellnessTrendsChart.tsx
  - says: The card also draws steps, VO2max, body fat, Body Battery, Garmin stress, respiration and pulse ox, each only when a day holds it.
    proof: src/features/wellness/components/WellnessTrendsChart.tsx#EXTRA_FIGURES
  - says: A day selected on the activity calendar lists the same extra figures after the logged values.
    proof: src/features/fitness/lib/calendarDayReadout.ts#LOGGED_ORDER
  - says: The card is absent when no source gives wellness.
    proof: src/features/wellness/hooks/useHasWellnessSource.ts
  - says: The wellness order screen offers each connector Up and Down, and a way to take wellness from one only.
    proof: src/features/settings/components/WellnessConnectorOrder.tsx
  - says: Each wellness figure is taken from the first source in the order that has it.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/wellness_resolve.rs#resolve_day
  - says: HRV measured by different methods is labelled and never mixed in one trend.
    proof: src/features/wellness/lib/wellnessSourceCopy.ts
  - says: Smoothing offers Auto and a choice of window, and Auto widens with the range.
    proof: src/shared/math/smoothing.ts
---

Under fitnessdiagrammet er der et kort over, hvordan din krop har det: **{{label metrics.hrv}}**, **{{label wellness.restingHR}}**, **{{label wellness.sleep}}**, **{{label wellness.sleepScore}}** og **{{label wellness.weight}}**.

{{walk fitness-wellness}}

Hvis intet giver Veloq velværedata, er kortet der slet ikke. Vælg en periode, så viser hver række laveste, højeste og gennemsnit for den. Træk for at læse en dag.

## Hvor hvert tal kommer fra

Fire ting kan levere velvære: intervals.icu, en Garmin-forbindelse, Health Connect på Android og Apple Health på iPhone og iPad. For hver dag tager Veloq hvert tal fra den **første kilde i din rækkefølge, der har det tal**. HRV kan komme fra Garmin, mens vægten kommer fra intervals.icu samme dag. Vægt læser også de aktivitetsfiler, du har importeret, efter de fire kilder.

Som standard er rækkefølgen intervals.icu, Garmin, Health Connect, Apple Health. Med to eller flere forbindelser slået til dukker en **{{label sources.wellnessOrder.title}}**-indstilling op på Konto-skærmen. Flyt en forbindelse op eller ned, eller sæt **{{label sources.wellnessOrder.useFrom}}** til én forbindelse.

Det kan hver af dem give:

- **Garmin** (kræver din Garmin-nøgle): hvilepuls, HRV som sidste nats gennemsnit, søvn, søvnscore, vægt, kropsfedt, VO2max og skridt. Kun Garmin giver også Body Battery, sin egen stress, respiration og pulsoximetri.
- **Health Connect** (Android): hvilepuls, HRV, søvn og vægt.
- **Apple Health** (iPhone og iPad): hvilepuls, HRV, søvn, vægt og skridt.
- **intervals.icu** er den eneste kilde til ømhed, træthed, stress, humør og motivation.

## Skridt og Garmins tal

Under de fem mål tilføjer kortet en række for hvert af disse, som dine dage har: **{{label wellness.steps}}**, **{{label wellness.vo2max}}**, **{{label wellness.bodyFat}}**, **{{label wellness.bodyBattery}}**, **{{label wellness.garminStress}}**, **{{label wellness.respiration}}** og **{{label wellness.pulseOx}}**. En række uden tal i perioden udelades. Træk til en dag, og kortet navngiver, hvor dagens skridt og VO2max kom fra, og siger, hvilke tal der er Garmins.

**{{label wellness.garminStress}}** er det, uret målte. Det er ikke den stressscore, du selv logger på intervals.icu, og de to deler aldrig en række. De samme tal vises, når du vælger en dag i aktivitetskalenderen.

## HRV er ikke ét tal

Garmin, Apple Health og de andre måler HRV på forskellige måder. Veloq mærker hver af dem ("HRV, natligt gennemsnit", "HRV efter SDNN"). Hvis dine kilder skifter metode midtvejs, bliver hver aflæsning stadig tegnet, men linjen brydes, hvor metoden skifter, og udjævningen går aldrig hen over bruddet. Intervallet og gennemsnittet ved siden af rækken dækker den metode, som den viste dag har.

## Udjævning

Daglige aflæsninger støjer. Tryk på udjævningsbrikken for at vælge **{{label wellness.smoothingNone}}**, et vindue fra 3 til 28 dage eller **{{label wellness.smoothingAuto}}**. Auto bruger ingen udjævning for en uge og bliver bredere, i takt med at perioden gør. Linjen er udjævnet, men når du trækker til en dag, er aflæsningen dagens egen.

## Pile på oversigten

På oversigtskortet og i widgetten sammenligner en pil i dag med den nærmeste aflæsning en dag tilbage (en uge for vægt). Den har brug for tidligere aflæsninger at sammenligne med, og den ignorerer ændringer, der er for små til at betyde noget: 2 ms HRV, 1 slag i minuttet hvilepuls, 0,3 kg vægt. Vægt, træthed og form læses aldrig som bedre eller værre.
