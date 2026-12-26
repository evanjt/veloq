---
title: Health Connect
description: Trainingen en welzijn binnenhalen uit de apps op een Android-telefoon via Health Connect.
sidebar:
  order: 5
translatedFrom: 0824fc0c0f65880eb2a9f2b6297346ee99cad2bd
claims:
  - says: Health Connect brings activities and wellness from apps on the phone.
    proof: src/features/settings/components/AddSourceSheet.tsx#DETAIL_KEY
  - says: Health Connect shares the last 30 days with Veloq unless past data is allowed, and the source's page says so.
    proof: src/i18n/locales/en-GB.json#historyLimit
  - says: The history grant is changed in the phone's settings, and Veloq reads it again when you return to the app.
    proof: src/features/settings/components/SourcesList.tsx#healthConnectHistoryHeld
  - says: Veloq declares read permissions for Health Connect and no write.
    proof: src/features/health/index.ts
  - says: Deleting a workout in the health app removes it from Veloq unless you have added to it.
    proof: src/i18n/locales/en-GB.json#healthDeleteRemoves
  - says: Health Connect is ranked among the wellness sources after intervals.icu and Garmin, and before Apple Health.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/wellness_resolve.rs#PRECEDENCE
---

Op Android is Health Connect de plek waar de apps op je telefoon hun trainingen en dagelijkse cijfers neerzetten. Veloq leest eruit als één bron, dus een rit die is opgenomen door een horloge-app of een fietsapp kan de bibliotheek bereiken zonder account.

## Toevoegen

Voeg Health Connect toe via de lijst **{{label sources.title}}** op je accountpagina, met **{{label feed.emptyLibrary.addSource}}**. Veloq vraagt eerst of verzegelde kopieën van zijn gegevens naar je back-upopslag mogen, daarna vraagt Android welke soorten gegevens je deelt. Als er geen toegang wordt gegeven, zegt de bronpagina dat en wijst hij je naar de instellingen van de telefoon. Veloq leest alleen en verklaart geen schrijfrechten.

{{gallery sources-screen held}}

## Dertig dagen, tenzij je meer toestaat

Standaard deelt Health Connect de laatste 30 dagen. De pagina van de bron zegt dat zolang dat de grens is. Sta in de instellingen van de telefoon oudere gegevens toe en ga terug naar Veloq, dat de toestemming opnieuw leest, en de oudere geschiedenis komt binnen.

## Elke leesbeurt is een taak

Zolang Health Connect verbonden is, heeft de takenlijst onder Synchronisatie en downloads een rij die Je gezondheidsgegevens lezen heet. Elke leesbeurt is één run in de geschiedenis ervan, met hoeveel activiteiten hij toevoegde, wijzigde of verwijderde. Mislukt het welzijnsdeel van een leesbeurt nadat de trainingen binnen waren, dan eindigt de run als gedeeltelijk gelukt met de reden, en de pagina van de bron toont dezelfde reden.

## Een training verwijderen

Verwijder je een training in de gezondheidsapp, dan verdwijnt hij ook uit Veloq, tenzij je er iets aan hebt toegevoegd. De bron verwijderen is iets anders: elke training blijft staan.

## Met andere bronnen

De welzijnscijfers van een dag kunnen uit Health Connect komen wanneer intervals.icu en Garmin er geen hebben, en vóór Apple Health en bestanden. Zie [welk cijfer wint](../advanced/which-figure-wins/) en [een bron verwijderen](../removing-a-source/).
