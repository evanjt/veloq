---
title: Fitness in vijf minuten
description: De tab Fitness, zijn vier pagina's en het ene idee dat uitlegt van wie het cijfer is waar je naar kijkt.
sidebar:
  order: 2
translatedFrom: c501eb3cebf1560863eca219bdef6e7029001f58
claims:
  - says: The Fitness tab has four pages, Fitness, Calendar, Performance and Trends.
    proof: src/features/fitness/screens/FitnessScreen.tsx
  - says: One range picker serves the Fitness, Performance and Trends pages, and the sport chips sit on Performance and Trends.
    proof: src/features/fitness/components/SportToggleSelector.tsx
  - says: On the Fitness page the range picker sits over a strip of the year's days, and pressing or dragging on it selects a day that the fitness and wellness charts read until it is cleared.
    proof: src/features/stats/components/PeriodDayBar.tsx
  - says: The cards on a page can be hidden or reordered from the screen's edit sheet.
    proof: src/features/fitness/lib/fitnessLayout.ts
  - says: Load, fitness, fatigue and form are intervals.icu's, and a library without intervals.icu has none.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/fitness/fitness_series.rs#clear_worked_out_figures
---

De tab **{{label navigation.fitness}}** is waar de cijfers over *jou* wonen, in tegenstelling tot de cijfers over één activiteit. Hoe fit je bent, hoe moe, hoe je beste inspanningen zich verhouden, wat je drempels zijn.

{{walk tab-fitness}}

## Vier pagina's

Veeg zijwaarts, of tik op de naam bovenaan.

- **{{label fitnessScreen.places.fitness}}** bevat de grafiek {{label fitnessScreen.fitnessAndFatigue}} en je welzijnstrends. [Fitness, vermoeidheid en vorm](../fitness-fatigue-and-form/) zegt hoe je hem leest.
- **{{label fitnessScreen.places.calendar}}** is de weekkaart, een jaar aan dagen gekleurd naar hoe lang je bewoog, en dit jaar tegenover vorig jaar.
- **{{label fitnessScreen.places.performance}}** is je vermogens- of tempocurve. [Curves en beste inspanningen](../curves-and-best-efforts/) behandelt hem.
- **{{label fitnessScreen.places.trends}}** zijn trainingszones, geschatte FTP, drempel en aerobe ontkoppeling.

Eén bereikkiezer (van een week tot een jaar) stelt het tijdsbestek voor Fitness, Prestaties en Trends samen in. Op de pagina Fitness staat de kiezer boven een strook van de dagen van het jaar, één blok per dag, gearceerd naar hoe lang je bewoog, met het gekozen bereik erachter gekleurd. Druk of sleep op de strook om een dag te kiezen: de fitness- en welzijnsgrafieken lezen die dag, en **{{label fitnessScreen.clearDay}}** zet ze terug. De pagina Kalender heeft er geen, en zijn weekkaart heeft een eigen kiezer voor week, maand en langer. De sportchips (fietsen, hardlopen, zwemmen) verschijnen bij Prestaties en Trends. Tot je er een kiest neemt Veloq die van de drie die je de laatste tijd het meest deed, of je kunt **{{label settings.primarySport}}** instellen in Instellingen.

Trek omlaag om een synchronisatie te vragen.

## Het ene idee: van wie is het cijfer

Belasting, fitness, vermoeidheid en vorm zijn van intervals.icu. Veloq toont ze zoals intervals.icu ze levert en rekent er zelf geen uit:

- **Alleen intervals.icu.** Elk cijfer is van intervals.icu.
- **Intervals.icu plus andere bronnen** (bestanden, Garmin, de eigen opnames van de telefoon). Fitness, vermoeidheid en vorm zijn de dagen van intervals.icu. Een activiteit die intervals.icu niet heeft, heeft geen belasting en voegt er niets aan toe.
- **Geen intervals.icu.** Er is geen belasting, fitness, vermoeidheid of vorm. Totalen, de kalender, curves, beste inspanningen en welzijn zijn er nog wel.

[Van wie het cijfer is](../whose-number-it-is/) geeft het detail, en de korte lijst van wat je zonder intervals.icu niet krijgt.

## Twee dingen om als eerste te doen

1. Open de knop **{{label fitnessScreen.understandingMetrics}}** op de grafiek. Hij zegt wat de cijfers zijn en waar ze vandaan komen.
2. Controleer je drempels. Ze komen uit je bronnen, en je zones en de tijd in elk volgen ze. [Drempels en profiel](../thresholds-and-profile/) zegt waar elk vandaan komt.

## De details

Wil je de methode achter een cijfer, dan geven de [geavanceerde pagina's](../#the-detail) de rekensom.
