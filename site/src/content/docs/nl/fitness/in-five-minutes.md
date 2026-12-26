---
title: Fitness in vijf minuten
description: De tab Fitness, zijn vier pagina's en het ene idee dat uitlegt van wie het cijfer is waar je naar kijkt.
sidebar:
  order: 2
translatedFrom: 03c5f06898462946321bcda6efd0b1bcd316dabf
claims:
  - says: The Fitness tab has four pages, Fitness, Calendar, Performance and Trends.
    proof: src/features/fitness/screens/FitnessScreen.tsx
  - says: One range picker serves the Fitness, Performance and Trends pages, and Performance picks one sport of cycling, running and swimming from a row of icons.
    proof: src/features/fitness/components/FitnessSportRow.tsx
  - says: Trends offers an icon for every sport family the library holds, any number of them chosen, none chosen meaning every sport.
    proof: src/features/fitness/components/TrendsSportRow.tsx
  - says: Choosing cycling, running or swimming on Trends puts Performance on that sport's curve, and choosing a sport with no curve leaves Performance as it was.
    proof: src/features/fitness/screens/FitnessScreen.tsx
  - says: On the Fitness page the range picker sits over a strip of the year's days, and pressing or dragging on it selects a day that the fitness and wellness charts read until it is cleared.
    proof: src/features/stats/components/PeriodDayBar.tsx
  - says: Trends opens on a Volume card, a bar a day for a week or a month and a bar a week beyond, stacked by sport, whose average leaves out the bar still running.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/fitness/derivations/pooled/totals.rs#volume_spans
  - says: Hours, distance or load is one choice for the Trends page, shared by the Volume card and the year comparison.
    proof: src/features/fitness/screens/FitnessScreen.tsx
  - says: The cards on a page can be hidden or reordered from the screen's edit sheet.
    proof: src/features/fitness/lib/fitnessLayout.ts
  - says: With no intervals.icu and no wellness source, the Fitness tab opens on Calendar.
    proof: src/shared/app/fitnessEntry.ts
  - says: Load, fitness, fatigue and form are intervals.icu's, and a library without intervals.icu has none.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/fitness/fitness_series.rs#clear_worked_out_figures
  - says: The Calendar page holds the Week plan card, eight rows a week, Monday to Sunday then Any day, with arrows to step the week and an Open plan row that opens the Plan screen on that week.
    proof: src/features/fitness/components/sections/WeekPlanCard.tsx
  - says: The week plan is kept on the phone and in its backup, and works with no intervals.icu account.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/week_plan/plan_read.rs#build_weeks
---

De tab **{{label navigation.fitness}}** is waar de cijfers over _jou_ wonen, in tegenstelling tot de cijfers over één activiteit. Hoe fit je bent, hoe moe, hoe je beste inspanningen zich verhouden, wat je drempels zijn.

{{walk tab-fitness}}

## Vier pagina's

Veeg zijwaarts, of tik op de naam bovenaan.

- **{{label fitnessScreen.places.fitness}}** bevat de grafiek {{label fitnessScreen.fitnessAndFatigue}} en je welzijnstrends. [Fitness, vermoeidheid en vorm](../fitness-fatigue-and-form/) zegt hoe je hem leest.
- **{{label fitnessScreen.places.calendar}}** is je eigen plan voor de week, de weekkaart en een jaar aan dagen gekleurd naar hoe lang je bewoog. [Het scherm Plan](../the-plan-screen/) behandelt het plan.
- **{{label fitnessScreen.places.performance}}** is je vermogens- of tempocurve. [Curves en beste inspanningen](../curves-and-best-efforts/) behandelt hem.
- **{{label fitnessScreen.places.trends}}** is wat je hebt gedaan: je {{label fitnessScreen.volume}} over het bereik, trainingszones en dit jaar tegenover vorig jaar.

Zonder intervals.icu en zonder welzijnsbron is er geen fitness om te tonen, dus de tab opent op **{{label fitnessScreen.places.calendar}}**, met je eigen totalen.

Eén bereikkiezer (van een week tot een jaar) stelt het tijdsbestek voor Fitness, Prestaties en Trends samen in. Op de pagina Fitness staat de kiezer boven een strook van de dagen van het jaar, één blok per dag, gearceerd naar hoe lang je bewoog, met het gekozen bereik erachter gekleurd. Druk of sleep op de strook om een dag te kiezen: de fitness- en welzijnsgrafieken lezen die dag, en **{{label fitnessScreen.clearDay}}** zet ze terug. De pagina Kalender heeft dezelfde kiezer en strook vastgezet, dus een dag die je op een van de twee pagina's kiest, is de dag die beide tonen. Zijn weekkaart heeft een eigen kiezer voor week, maand en langer. Prestaties heeft een rij van drie sporticonen (fietsen, hardlopen en zwemmen) en noemt de sport die je kiest. Tot je er een kiest neemt Veloq die van de drie die je de laatste tijd het meest deed, of je kunt **{{label settings.primarySport}}** instellen in Instellingen. Trends heeft een icoon voor elke soort sport die je hebt gedaan. Tik er zoveel aan als je wilt, of geen enkele om alles mee te tellen. Kies je daar fietsen, hardlopen of zwemmen, dan gaat Prestaties naar dezelfde curve. Een sport zonder curve, zoals een krachttraining, laat Prestaties waar het was.

De kaart **{{label fitnessScreen.volume}}** tekent een staaf per dag voor een week of een maand, en een staaf per week, van maandag tot zondag, voor alles wat langer is. Elke staaf is gestapeld per sport in de kleur van die sport, dus een koppelweek van fietsen en hardlopen toont beide. Kies in de rij erboven een sport en alleen zijn staven blijven, met de schaal opnieuw getekend. De twee cijfers boven de staven zijn het gemiddelde per dag of week en het totaal van het bereik. Het gemiddelde telt alleen staven die zijn afgelopen, dus de staaf die nog loopt wordt als omtrek getekend en blijft erbuiten. Tik of sleep over een staaf om zijn data en cijfers op dezelfde twee plekken te zetten. **{{label stats.hours}}**, **{{label activity.distance}}** of **{{label metrics.load}}** is één keuze voor de pagina, en de jaarvergelijking volgt hem. Kracht heeft geen afstand, dus die combinatie krijgt een lege plot die dat zegt.

Trek omlaag om een synchronisatie te vragen.

## Je weekplan

De pagina **{{label fitnessScreen.places.calendar}}** bevat de kaart **{{label weekPlan.title}}**, onder de weekkaart tot je ze anders zet. Het is het plan dat je voor de week schrijft, in acht rijen: maandag tot en met zondag, dan **{{label weekPlan.anyDay}}**. Elke rij is één regel hoog, leeg of vol, dus de kaart verandert nooit van hoogte als er gegevens binnenkomen. Ze bevat het plan en niets anders. Wat je deed staat op de weekkaart eronder en op de pagina Fitness. Vooruit plannen, terugkijken en toewijzen wat je deed staan bij [je training plannen](../planning/).

{{walk fitness-calendar}}

- Tik op een rij met een regel om zijn dag te openen.
- Tik op een lege rij om een regel aan die dag toe te voegen.
- Gebruik de pijlen bovenaan om naar een andere week te gaan.
- **{{label plan.open}}**, onderaan, opent het [scherm Plan](../the-plan-screen/) op de week die de kaart toont, met wat je plande naast wat je deed.

Het plan wordt bewaard op je telefoon en in de back-up. Het werkt zonder intervals.icu-account, en een Veloq-bibliotheek met alleen bestanden, Garmin of een gezondheidsbron heeft er net zo een.

## Het ene idee: van wie is het cijfer

Belasting, fitness, vermoeidheid en vorm zijn van intervals.icu. Veloq toont ze zoals intervals.icu ze levert en rekent er zelf geen uit:

- **Alleen intervals.icu.** Elk cijfer is van intervals.icu.
- **intervals.icu plus andere bronnen** (bestanden, Garmin, de eigen opnames van de telefoon). Fitness, vermoeidheid en vorm zijn de dagen van intervals.icu. Een activiteit die intervals.icu niet heeft, heeft geen belasting en voegt er niets aan toe.
- **Geen intervals.icu.** Er is geen belasting, fitness, vermoeidheid of vorm. Totalen, de kalender, curves, beste inspanningen en welzijn zijn er nog wel.

[Van wie het cijfer is](../whose-number-it-is/) geeft het detail, en de korte lijst van wat je zonder intervals.icu niet krijgt.

## Twee dingen om als eerste te doen

1. Open de knop **{{label fitnessScreen.understandingMetrics}}** op de grafiek. Hij zegt wat de cijfers zijn en waar ze vandaan komen.
2. Controleer je drempels. Ze komen uit je bronnen, en je zones en de tijd in elk volgen ze. [Drempels en profiel](../thresholds-and-profile/) zegt waar elk vandaan komt.

## De details

Wil je de methode achter een cijfer, dan geven de [geavanceerde pagina's](../#the-detail) de rekensom.
