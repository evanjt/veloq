---
title: Wat Veloq is
description: Wat Veloq met je activiteiten doet, wat het bewaart en waar het dat bewaart.
sidebar:
  order: 1
translatedFrom: e2fd32820cba1e6ac70bc6ffe2fe224abffdfe19
claims:
  - says: The library is one database file in the app's own storage, and no Veloq server holds training data.
    proof: src/shared/native/engine.ts
  - says: The only Veloq server pieces are a sign-in relay at auth.veloq.fit and push device tokens.
    proof: src/features/auth/constants.ts#OAUTH
  - says: Sections and routes are found on the phone from tracks already in the library.
    proof: modules/veloqrs/rust/tracematch/src/sections/mod.rs
  - says: The app runs on Android and iOS at or above the stated versions.
    proof: app.json
---

Veloq leest je activiteiten en laat ze gedetailleerder zien dan de plek waar ze vandaan komen. Het tekent ze op een kaart, telt de tijd in elke zone en merkt op welke wegen en beklimmingen je steeds weer opzoekt. Belasting, fitness, vermoeidheid en vorm komen van intervals.icu, dus zonder intervals.icu-account worden ze niet getoond.

Het is gebouwd rond één idee: de cijfers zijn van jou, en ze staan op je telefoon.

## Wat het bewaart

Alles gaat in een **bibliotheek**, één databasebestand in de eigen opslag van de app. Activiteiten, welzijnsgegevens, secties, instellingen en de berekeningen erover staan er allemaal in. Er is geen Veloq-account en geen Veloq-server die je training bewaart. Twee kleine onderdelen worden gehost: de relay die een inlogsessie bij intervals.icu afrondt (die houdt het geheim van de app vast, niet jouw gegevens) en de pushtokens waarmee meldingen je telefoon vinden.

Secties en routes worden ook op de telefoon uitgerekend, uit tracks die je al hebt. Zie [routes en secties](../../routes-and-sections/).

## Waar de activiteiten vandaan komen

Een bibliotheek kan uit meer dan één plek gevuld worden, en geen ervan is verplicht:

- **intervals.icu**, de rijkste bron. Veloq is er niet mee verbonden. Het levert de geplande agenda, je profiel en zijn eigen cijfers.
- **Een Garmin-sleutel**, voor Garmins activiteiten zonder intervals.icu-account.
- **Bestanden** die je importeert: FIT, GPX, TCX en exports van een heel account.
- **Health Connect** of **Apple Health**, waar de telefoon ze biedt.
- **Opnemen** van een activiteit in Veloq zelf.

De volgende pagina, [manieren om binnen te komen](../ways-in/), loopt de keuzes met je door.

## Wat het nodig heeft

Veloq draait op Android {{fact os.androidMin}} en nieuwer, en op iOS {{fact os.iosMin}} en nieuwer.

## Wat je hierna leest

Wil je eerst kijken voordat je springt, probeer dan [de demo](../the-demo/). Weet je wat je wilt, ga dan naar [manieren om binnen te komen](../ways-in/).
