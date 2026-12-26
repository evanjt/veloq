---
title: Fra 0.4
description: Hvad der ændrer sig, når du opdaterer fra 0.4, hvad der virker som før, og hvor hver ændring er forklaret.
sidebar:
  order: 5
translatedFrom: 894dec1863f8e9c536f023bb52b8a2d57f840e43
claims:
  - says: Removing a source keeps the data it brought into the library.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/library/sources.rs
  - says: Form reads as absolute, as a percent of fitness, or on Auto, which follows the intervals.icu profile.
    proof: src/app/display-settings.tsx
---

Når du opdaterer, beholder du dit bibliotek på telefonen. intervals.icu virker som før. Ændringerne herunder er dem, du bør kende til.

## Hvad der er nyt

- **Flere kilder.** Garmin, Apple Health eller Health Connect og dine egne filer kan ligge ved siden af intervals.icu. [Kilder](../../sources/) fortæller, hvordan hver især fylder biblioteket. Når du fjerner en, bliver det, den har hentet.
- **Hvilken kilde der kommer først.** Wellness-rækkefølgen afgør, hvilket tal der bruges, når to kilder giver det samme. [Hvilket tal vinder](../../sources/advanced/which-figure-wins/) forklarer reglen.
- **Form som en andel af fitness.** Sæt **{{label settings.formDisplay}}** til procent under **{{label settings.display}}**, eller lad den stå på Auto for at følge intervals.icu. [Fitness, træthed og form](../../fitness/fitness-fatigue-and-form/) forklarer tallene.
- **Backups venter på en gendannelsesnøgle.** Gem en én gang, så fortsætter de daglige backups. [Gendannelsesnøgle](../../backup-and-privacy/recovery-key/) viser hvordan.

{{walk settings-display}}

## Hvad der er ændret

- Højde kommer kun fra det, enheden har optaget. Profiler, hældninger og bedste stigninger kan se anderledes ud.
- Antal passager tælles om ved den første åbning, og strækninger kan flytte sig, næste gang registreringen kører.
- Nogle tal regnes ud på en anden måde: tærskeltempo, gennemsnitsfart, øverste effektzone og glidende perioder.

## Hvad der er væk

- GPX- eller GeoJSON-eksporten af hver aktivitet.
- Søg efter matches på en aktivitet.
