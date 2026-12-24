---
title: Een activiteit zoeken
description: Zoeken op naam, beperken op datum, afstand, duur, hoogtemeters, sport en label, en wat te doen als niets past.
sidebar:
  order: 3
translatedFrom: 98706ba3a5851cab3d259b452791e20069641b3a
claims:
  - says: The search field looks through the whole library on the phone, matching the name or the sport, ignoring case, accents and surrounding spaces.
    proof: src/features/activity/lib/feedFilter.ts
  - says: The filter panel has Last 90 days, This year and Last year presets, and bars for date, distance, duration and climb.
    proof: src/features/activity/components/FeedFilterPanel.tsx
  - says: A bar with both handles on its ends is no filter.
    proof: src/features/activity/lib/feedFilter.ts
  - says: Filters of different kinds all have to hold, and chips of one kind are alternatives.
    proof: src/features/activity/lib/feedFilter.ts
  - says: When the phone's list runs out and a name or dates are set, the feed offers a search of intervals.icu.
    proof: src/features/activity/lib/remoteSearch.ts
---

Tik op het zoekveld bovenaan de feed: het opent de filters en neemt een naam aan. Beide werken op de hele bibliotheek op je telefoon, niet alleen op het deel waar je doorheen hebt gescrold.

{{walk tab-feed}}

## Zoeken

Het veld vergelijkt met de naam of de sport van een activiteit. Hoofdletters, accenten en losse spaties maken niet uit, dus hoofdletters vinden nog steeds een naam in kleine letters. De sport telt ook mee: zoeken op het type open water vindt de zwemtrainingen. Het veld focussen opent de filters. Een naam bevestigen sluit ze en houdt de naam als chip, en de zoekbalk sluiten wist de naam en sluit ze.

## Filters

Het paneel blijft boven de lijst vastgezet zolang het open is.

{{walk feed-filter-panel}}

- **Sportchips**, zoals fietsen, hardlopen, water, wandelen en kracht.
- **Vier knoppen**, Datum, Afstand, Duur en Hoogtemeters, twee bij twee op een telefoon. Op een knop drukken toont de balk eronder en verbergt een andere, en nog eens drukken verbergt hem. Een knop waarvan het filter is ingesteld is gemarkeerd. Elke balk heeft twee handvatten; laat je ze allebei op de uiteinden staan, dan filtert hij niets. De datumbalk heeft voorinstellingen voor de laatste 90 dagen, dit jaar en vorig jaar.
- **Hoogtemeters** biedt een keuze tussen Totaal en Per km (Per mijl bij imperiale eenheden) over één balk. Totaal zijn alle gestegen meters. Per km deelt de stijging door de afstand in kilometers, dus een activiteit korter dan een kilometer, of zonder afstand of zonder stijging, heeft er geen en wordt weggelaten zolang het is ingesteld. Beide kunnen worden ingesteld, en ze combineren. De knop ontbreekt als geen enkele activiteit in de bibliotheek een stijging heeft, en het zoeken in je intervals.icu-account wordt niet aangeboden zolang er een bereik voor hoogtemeters is ingesteld.
- **Labelchips**, de meest gebruikte eerst. Zie [een activiteit bewerken](../editing-an-activity/) voor waar labels vandaan komen.

Verschillende soorten filters tellen op: een run, én meer dan tien kilometer, én vorig jaar. Chips van één soort zijn alternatieven: twee gekozen sporten tonen een van beide.

Met het paneel dicht verschijnt elk actief filter als chip die je kunt verwijderen, met een aantal van wat er paste.

## Niets gevonden

De feed zegt welke filters hij gebruikte en biedt **{{label common.clearFilters}}** aan.

## Als de telefoon het niet heeft

Is de lijst uitgeput en heb je een naam getypt of een datumbereik ingesteld, dan verschijnt **{{label feed.remote.offer}}**. Het vraagt het aan intervals.icu, toont wat het vindt onder een eigen kop, en tikken op een resultaat downloadt en opent het. Hiervoor moet een intervals.icu-account verbonden zijn. Intervals.icu beperkt hoeveel resultaten een zoekopdracht op naam geeft, en de app zegt het wanneer dat gebeurt.

De kaart heeft eigen filters, beschreven in [de kaart](../the-map/).
