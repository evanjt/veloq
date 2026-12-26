---
title: intervals.icu
description: Wat inloggen met intervals.icu brengt, hoe het up-to-date blijft, en OAuth tegenover een API-sleutel.
sidebar:
  order: 2
translatedFrom: 1b15a343fe66e6317625e76a25c6151508f42bdf
claims:
  - says: The intervals.icu source brings activities, wellness, fitness and form, the training calendar, and profile and zones.
    proof: src/features/settings/components/SourcesList.tsx#BRINGS_NOUNS
  - says: Signing in with intervals.icu asks for read access to activities, wellness, the calendar and settings, and asks for write access to activities when the first recording wants to upload.
    proof: src/features/auth/constants.ts
  - says: An API key is checked with intervals.icu before it is kept.
    proof: src/features/auth/hooks/useApiKeyLogin.ts
  - says: Push notifications are available with an OAuth sign-in and not with an API key.
    proof: src/shared/app/source/index.ts#remotePush
  - says: A signed-in intervals.icu source shows a button to use an API key instead, or OAuth instead, from its own page.
    proof: src/features/settings/components/SourcesList.tsx#useIntervalsKeySwitch
  - says: Fitness, fatigue, form and eFTP come from intervals.icu alone and stay blank without it.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/wellness_resolve.rs#PRECEDENCE
  - says: Removing an OAuth intervals.icu source also ends Veloq's access at intervals.icu, for every phone using the account.
    proof: src/features/settings/components/SourcesList.tsx#endRemoteAccess
---

intervals.icu is de bron met het meeste erin. Veloq heeft geen eigen account en geen server die je training bewaart: de aanmelding verbindt de bibliotheek op je telefoon met je intervals.icu-account, en de activiteiten worden naar de telefoon gekopieerd.

## Wat het brengt

Activiteiten, welzijn, fitness en vorm, de trainingsagenda en je profiel en zones. Fitness, vermoeidheid, vorm en eFTP zijn cijfers die intervals.icu uitrekent, dus ze blijven leeg zonder. Nieuwe activiteiten komen binnen wanneer intervals.icu ze pusht, wat de OAuth-aanmelding nodig heeft.

## Twee manieren om in te loggen

- **OAuth** is de gebruikelijke manier. Je logt in op de eigen pagina van intervals.icu, Veloq vraagt leestoegang tot je activiteiten, welzijn, agenda en instellingen, en vraagt pas om schrijftoegang wanneer de eerste opname wil uploaden. De uitwisseling loopt via een kleine relay die het geheim van de app vasthoudt en niets van jouw gegevens. Daardoor kan intervals.icu meldingen naar de telefoon pushen.
- **Een API-sleutel** is een sleutel die je kopieert uit je intervals.icu-instellingen. Veloq controleert hem bij intervals.icu voordat hij hem bewaart. Hij kan geen pushmeldingen ontvangen.

Open de bron in je lijst **{{label sources.title}}** om van de ene naar de andere te wisselen. Welke je gebruikte staat op de pagina van de bron.

{{gallery source-detail intervals}}

## Als je daar een activiteit verwijdert

Een activiteit die je op intervals.icu verwijdert, is bij de volgende synchronisatie van de telefoon verdwenen, tenzij een andere bron haar ook heeft. Veloq bewaart er een geschiedenisregel voor met haar naam, sport, start, afstand en de reden dat ze verdween. De regel blijft staan nadat de activiteit weg is.

## Eraf halen

intervals.icu verwijderen laat elke activiteit en elk cijfer staan dat het bracht. Een OAuth-aanmelding wordt ook bij intervals.icu beëindigd, waardoor elke andere telefoon met hetzelfde account wordt uitgelogd. Zie [een bron verwijderen](../removing-a-source/).

Voor wat een bron geeft dat de andere niet geven, zie [wat werkt zonder intervals.icu](../advanced/without-intervals-icu/).
