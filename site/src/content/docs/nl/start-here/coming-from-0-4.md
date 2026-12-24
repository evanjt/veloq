---
title: Van 0.4 komend
description: Wat er verandert als je van 0.4 updatet, wat werkt zoals het deed en waar elke wijziging wordt uitgelegd.
sidebar:
  order: 5
translatedFrom: 894dec1863f8e9c536f023bb52b8a2d57f840e43
claims:
  - says: Removing a source keeps the data it brought into the library.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/library/sources.rs
  - says: Form reads as absolute, as a percent of fitness, or on Auto, which follows the intervals.icu profile.
    proof: src/app/display-settings.tsx
---

Updaten laat je bibliotheek op de telefoon staan. intervals.icu werkt zoals het deed. De wijzigingen hieronder zijn degene die je moet kennen.

## Wat nieuw is

- **Meer bronnen.** Garmin, Apple Health of Health Connect en je eigen bestanden kunnen naast intervals.icu staan. [Bronnen](../../sources/) legt uit hoe elk de bibliotheek vult. Een bron verwijderen laat wat hij bracht staan.
- **Welke bron voorgaat.** De welzijnsvolgorde bepaalt welk cijfer wordt gebruikt als twee bronnen hetzelfde cijfer geven. [Welk cijfer wint](../../sources/advanced/which-figure-wins/) legt de regel uit.
- **Vorm als aandeel van fitness.** Zet **{{label settings.formDisplay}}** op een percentage onder **{{label settings.display}}**, of laat hem op Auto staan om intervals.icu te volgen. [Fitness, vermoeidheid en vorm](../../fitness/fitness-fatigue-and-form/) legt de cijfers uit.
- **Back-ups wachten op een herstelsleutel.** Bewaar er eenmaal een en de dagelijkse back-ups gaan door. [Herstelsleutel](../../backup-and-privacy/recovery-key/) laat zien hoe.

{{walk settings-display}}

## Wat veranderd is

- Hoogte komt alleen uit wat het apparaat heeft opgenomen. Profielen, hellingen en klimrecords kunnen anders uitvallen.
- Het aantal passages wordt bij de eerste keer openen opnieuw geteld, en secties kunnen verschuiven wanneer de detectie weer draait.
- Sommige cijfers worden anders berekend: drempeltempo, gemiddelde snelheid, hoogste vermogenszone en meelopende periodes.

## Wat verdwenen is

- De GPX- of GeoJSON-export van elke activiteit.
- Zoeken naar overeenkomsten bij een activiteit.
