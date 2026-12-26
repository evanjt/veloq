---
title: Fitness på fem minutter
description: Fitness-fanen, dens fire sider og den ene idé, der forklarer, hvis tal du kigger på.
sidebar:
  order: 2
translatedFrom: 3c57dc3e4abf3463f82c616ca3eff6ca147ce3ed
claims:
  - says: The Fitness tab has four pages, Fitness, Calendar, Performance and Trends.
    proof: src/features/fitness/screens/FitnessScreen.tsx
  - says: One range picker serves the Fitness, Performance and Trends pages, and the sport chips sit on Performance and Trends.
    proof: src/features/fitness/components/FitnessSportRow.tsx
  - says: On the Fitness page the range picker sits over a strip of the year's days, and pressing or dragging on it selects a day that the fitness and wellness charts read until it is cleared.
    proof: src/features/stats/components/PeriodDayBar.tsx
  - says: The cards on a page can be hidden or reordered from the screen's edit sheet.
    proof: src/features/fitness/lib/fitnessLayout.ts
  - says: Load, fitness, fatigue and form are intervals.icu's, and a library without intervals.icu has none.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/fitness/fitness_series.rs#clear_worked_out_figures
---

Fanen **{{label navigation.fitness}}** er der, hvor tallene om *dig* bor, til forskel fra tallene om én enkelt aktivitet. Hvor fit du er, hvor træt, hvordan dine bedste indsatser står i forhold til hinanden, og hvad dine tærskler er.

{{walk tab-fitness}}

## Fire sider

Stryg sidelæns, eller tryk på navnet øverst.

- **{{label fitnessScreen.places.fitness}}** har diagrammet {{label fitnessScreen.fitnessAndFatigue}} og dine velværetrends. [Fitness, træthed og form](../fitness-fatigue-and-form/) fortæller, hvordan du læser det.
- **{{label fitnessScreen.places.calendar}}** er ugekortet, et år af dage farvet efter, hvor længe du har bevæget dig, og i år mod sidste år.
- **{{label fitnessScreen.places.performance}}** er din effekt- eller tempokurve. [Kurver og bedste indsatser](../curves-and-best-efforts/) gennemgår den.
- **{{label fitnessScreen.places.trends}}** er træningszoner, estimeret FTP, tærskel og aerob afkobling.

Én periodevælger (fra en uge op til et år) sætter perioden for Fitness, Performance og Trends på én gang. På Fitness-siden sidder vælgeren over en stribe af årets dage, ét felt for hver, farvet efter hvor længe du har bevæget dig, med den valgte periode tonet bagved. Tryk eller træk på striben for at vælge en dag: fitness- og velværediagrammerne læser så den dag, og **{{label fitnessScreen.clearDay}}** sætter dem tilbage. Kalendersiden har ingen, og dens ugekort har sin egen vælger for uge, måned og længere. Sportsbrikkerne (cykling, løb, svømning) vises på Performance og Trends. Indtil du vælger en, tager Veloq den af de tre, du har lavet mest på det seneste, eller du kan sætte **{{label settings.primarySport}}** i Indstillinger.

Træk ned for at bede om en synkronisering.

## Den ene idé: hvis tal er det

Belastning, fitness, træthed og form er intervals.icu's. Veloq viser dem, som intervals.icu leverer dem, og regner ingen af dem ud selv:

- **Kun intervals.icu.** Alle tal er intervals.icu's.
- **intervals.icu plus andre kilder** (filer, Garmin, telefonens egne optagelser). Fitness, træthed og form er intervals.icu's dage. En aktivitet, som intervals.icu ikke har, har ingen belastning og tilføjer intet til dem.
- **Ingen intervals.icu.** Der er ingen belastning, fitness, træthed eller form. Totaler, kalenderen, kurver, bedste indsatser og velvære er der stadig.

[Hvis tal det er](../whose-number-it-is/) har detaljerne og den korte liste over det, du ikke får uden intervals.icu.

## To ting, der er værd at gøre først

1. Åbn knappen **{{label fitnessScreen.understandingMetrics}}** på diagrammet. Den fortæller, hvad tallene er, og hvor de kommer fra.
2. Tjek dine tærskler. De kommer fra dine kilder, og dine zoner og tiden i hver af dem følger dem. [Tærskler og profil](../thresholds-and-profile/) fortæller, hvor hver af dem kommer fra.

## Detaljerne

Når du vil se metoden bag et tal, giver [de avancerede sider](../#the-detail) regnestykket.
