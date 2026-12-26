---
title: Apple Health
description: Trainingen en, als je dat kiest, welzijn binnenhalen uit Apple Health op een iPhone.
sidebar:
  order: 4
translatedFrom: 0930c6de87fdc0b74373a74c50868d05d064184a
claims:
  - says: Apple Health brings activities and wellness from the health store on the phone.
    proof: src/features/settings/components/AddSourceSheet.tsx#DETAIL_KEY
  - says: Veloq reads from Apple Health and writes nothing to it.
    proof: src/features/health/lib/appleHealthAvailable.ts
  - says: Wellness from Apple Health is a switch of its own, which reads resting heart rate, HRV, sleep, body weight and steps into your wellness days.
    proof: src/i18n/locales/en-GB.json#wellnessDescription
  - says: Deleting a workout in the health app removes it from Veloq unless you have added to it.
    proof: src/i18n/locales/en-GB.json#healthDeleteRemoves
  - says: Adding Apple Health asks first whether sealed copies of its data may go to the backup storage you chose.
    proof: src/features/settings/lib/autobackup/healthNotice.ts
  - says: Apple Health is ranked among the wellness sources after intervals.icu, Garmin and Health Connect.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/wellness_resolve.rs#PRECEDENCE
---

Op een iPhone is Apple Health een bron op zich. Het bevat trainingen van je horloge en van andere apps, en Veloq leest ze in de bibliotheek, met hun routes, hartslag, vermogen, cadans, snelheid en afstand.

## Toevoegen

Voeg Apple Health toe via de lijst **{{label sources.title}}** op je accountpagina, met **{{label feed.emptyLibrary.addSource}}**. Veloq vraagt het eerst zelf voordat het de telefoon vraagt: verzegelde kopieën van je Apple Health-gegevens kunnen naar de back-upopslag die je koos, en niets daar is te lezen zonder je back-upsleutel. Daarna vraagt de telefoon welke soorten gegevens je deelt. Je kunt minder toestaan, en Veloq leest alleen wat je toestaat.

{{gallery sources-screen held}}

## Welzijn is een tweede schakelaar

Trainingen komen met de bron mee. Welzijn, dus rusthartslag, HRV, slaap, lichaamsgewicht en stappen, is een schakelaar op de pagina van de bron, omdat veel mensen die al van Garmin of intervals.icu krijgen. Met de schakelaar aan is Apple Health een van de bronnen waaruit een welzijnsdag een cijfer kan halen, gerangschikt na intervals.icu, Garmin en Health Connect. [Welk cijfer wint](../advanced/which-figure-wins/) heeft de volgorde.

## Elke leesbeurt is een taak

Zolang Apple Health verbonden is, heeft de takenlijst onder Synchronisatie en downloads een rij die Je gezondheidsgegevens lezen heet. Elke leesbeurt is één run in de geschiedenis ervan, met hoeveel activiteiten hij toevoegde, wijzigde of verwijderde. Mislukt het welzijnsdeel van een leesbeurt nadat de trainingen binnen waren, dan eindigt de run als gedeeltelijk gelukt met de reden, en de pagina van de bron toont dezelfde reden.

## Een training verwijderen

Veloq leest en schrijft niets terug. Verwijder je een training in de gezondheidsapp, dan verdwijnt hij ook uit Veloq, tenzij je er iets aan hebt toegevoegd. De bron verwijderen is iets anders: elke training blijft staan.

Zie [een bron verwijderen](../removing-a-source/).
