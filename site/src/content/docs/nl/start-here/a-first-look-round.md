---
title: Een eerste rondkijkje
description: De vijf tabs, wat er op elk staat en waar de instellingen zitten.
sidebar:
  order: 4
translatedFrom: fa62281cde224fa213e0a92ddd859caffb8d1345
claims:
  - says: The app has five tabs, Feed, Map, Fitness, Insights and Settings.
    proof: src/shared/ui/BottomTabBar.tsx
  - says: The feed lists activities newest first and can be searched by name and filtered.
    proof: src/features/home/components/FeedScreen.tsx
  - says: The map shows every activity on one map.
    proof: src/features/maps/screens/MapScreen.tsx
  - says: The Fitness tab has four pages, Fitness, Calendar, Performance and Trends.
    proof: src/features/fitness/screens/FitnessScreen.tsx
  - says: With no intervals.icu and no wellness source, the Fitness tab opens on Calendar.
    proof: src/shared/app/fitnessEntry.ts
  - says: Insights cards are chosen by rules on the phone.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/insights/rank.rs#rank
  - says: Settings groups its rows under Appearance, Data and recording, and Library and backup, with the app tour under About.
    proof: src/features/settings/screens/SettingsTabScreen.tsx
---

Hoe je ook binnenkwam, je komt uit op dezelfde vijf tabs onderaan. Dit staat er op elk. Je hebt er geen gids bij nodig, maar het scheelt wat getik.

## {{label navigation.feed}}

{{walk tab-feed}}

Je activiteiten, de nieuwste eerst, elk als kaart met zijn kaartje, afstand, tijd en een balk die laat zien hoe lang je in elke zone zat. Trek omlaag om te synchroniseren, typ in het zoekveld om er een op naam te vinden en open de filters om te beperken op datum, afstand, duur, sport of label. Tik op een kaart om de activiteit te openen. Houd hem ingedrukt voor een menu.

## {{label navigation.map}}

{{walk tab-map}}

Elke activiteit op één kaart. Stippen vormen groepjes als ze dicht bij elkaar liggen, en tracks verschijnen als je inzoomt. Op de kaart woont de heatmap, en daar verschijnen secties zodra Veloq er een paar gevonden heeft. Zie [kaarten en grafieken](../../maps-and-charts/).

## {{label navigation.fitness}}

{{walk tab-fitness}}

Vier pagina's waartussen je veegt: **Fitness** (fitness en vermoeidheid in de tijd), **Kalender**, **Prestaties** (je beste inspanningen bij elke duur) en **Trends**. Zie [fitnesswetenschap](../../fitness/). Een bibliotheek met noch een intervals.icu-account noch een welzijnsbron opent op **Kalender**, die geen van beide nodig heeft.

## {{label navigation.insights}}

{{walk tab-insights}}

Een korte lijst met dingen die het weten waard zijn, gekozen door regels die op je telefoon draaien: een nieuw record op een sectie, een fitnessmijlpaal, deze week tegenover de vorige. Daarnaast zijn er lijsten van je routes en secties. Zie [routes en secties](../../routes-and-sections/).

## {{label navigation.settings}}

{{walk tab-settings}}

De rijen zijn gegroepeerd naar doel: **{{label settings.groupShows}}**, **{{label settings.groupCollects}}** en **{{label settings.groupKeeps}}**, waar routes en secties, back-up, gekoppelde computers en import onder vallen. Je account is de bovenste rij. Onderaan speelt **{{label settings.appTour}}** een korte rondleiding door de app opnieuw af, en **{{label settings.releaseNotes}}** laat zien wat er veranderd is.

## Hoe nu verder

- Kies een sectie die je vaak rijdt of loopt en open de pagina ervan.
- Zet de [back-up](../../data/) aan voordat je hem nodig hebt.
- Kom terug naar de [manieren om binnen te komen](../ways-in/) als je een bron wilt toevoegen.
