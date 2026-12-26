---
title: intervals.icu
description: Wat inloggen met intervals.icu brengt, hoe het up-to-date blijft, en OAuth tegenover een API-sleutel.
sidebar:
  order: 2
translatedFrom: 5aa0b1cb49b90b1ed872cd2b92d8c773fcaef1ba
claims:
  - says: The intervals.icu source brings activities, wellness, fitness and form, the training calendar, and profile and zones.
    proof: src/features/settings/components/SourcesList.tsx#BRINGS_NOUNS
  - says: Signing in with intervals.icu asks for read access to activities, wellness, the calendar and settings, and asks for write access to activities when the first recording wants to upload, and for write access to the calendar when Keep my plan in step is turned on.
    proof: src/features/auth/constants.ts
  - says: Keeping the plan in step sends your own entries to the intervals.icu calendar only when its switch is on, and is described on its own page.
    proof: src/features/settings/components/PlanExchangeGroup.tsx
  - says: An API key is checked with intervals.icu before it is kept.
    proof: src/features/auth/hooks/useApiKeyLogin.ts
  - says: Push notifications are available with an OAuth sign-in and not with an API key.
    proof: src/shared/app/source/index.ts#remotePush
  - says: A signed-in intervals.icu source shows a button to use an API key, or to sign in with intervals.icu instead, from its own page.
    proof: src/features/settings/components/SourcesList.tsx#useIntervalsKeySwitch
  - says: Fitness, fatigue, form and eFTP come from intervals.icu alone and stay blank without it.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/wellness_resolve.rs#PRECEDENCE
  - says: Removing an OAuth intervals.icu source also ends Veloq's access at intervals.icu, for every phone using the account.
    proof: src/features/settings/components/SourcesList.tsx#endRemoteAccess
  - says: The temperature, feels-like and wind on an activity are the weather intervals.icu holds for it, and its activity streams carry them.
    proof: modules/veloqrs/rust/veloqrs/src/net/intervals/endpoints.rs#DEFAULT_STREAM_TYPES
  - says: intervals.icu sends them with the activity, and the activity list says whether it holds weather for each one.
    proof: modules/veloqrs/rust/veloqrs/src/net/intervals/wire.rs#ACTIVITY_FIELDS
  - says: Veloq asks no weather service and sends no position or time to get any.
    proof: modules/veloqrs/rust/veloqrs/src/net/intervals/mod.rs#BASE_URL
  - says: An activity intervals.icu holds no weather for shows none, and a temperature from the device's sensor names the device.
    proof: src/features/activity/components/stats/useActivityStats.ts#fromWeather
  - says: The Conditions card's context reads Weather from intervals.icu when the temperature is intervals.icu's.
    proof: src/features/activity/components/stats/useActivityStats.ts#conditionParts
  - says: The background jobs page says the sync and the downloads bring the weather intervals.icu holds for each activity.
    proof: src/features/settings/components/BackgroundJobPage.tsx#Source
---

intervals.icu is de bron met het meeste erin. Veloq heeft geen eigen account en geen server die je training bewaart: de aanmelding verbindt de bibliotheek op je telefoon met je intervals.icu-account, en de activiteiten worden naar de telefoon gekopieerd.

## Wat het brengt

Activiteiten, welzijn, fitness en vorm, de trainingsagenda en je profiel en zones. De agenda wordt helemaal gelezen en op de telefoon bewaard. Wat Veloq ernaar terug kan sturen, en wanneer, staat bij [plannen uitwisselen](../exchanging-plans/). Fitness, vermoeidheid, vorm en eFTP zijn cijfers die intervals.icu uitrekent, dus ze blijven leeg zonder. Nieuwe activiteiten komen binnen wanneer intervals.icu ze pusht, wat de OAuth-aanmelding nodig heeft.

## Weer

De temperatuur, de gevoelstemperatuur en de wind van een activiteit zijn het weer dat intervals.icu ervoor heeft. intervals.icu stuurt het mee met de activiteit, en Veloq kopieert het met de rest naar je telefoon. Veloq vraagt geen weerdienst om gegevens en stuurt geen positie of tijd om er een te krijgen. Een activiteit waarvoor intervals.icu geen weer heeft, toont geen weer.

Bij een activiteit staat op de regel van de temperatuur **{{label activity.stats.weatherFromIntervals}}** wanneer de temperatuur van intervals.icu komt. Een temperatuur die als die van je apparaat is aangegeven, is de eigen sensor van de opname, en de kaart noemt het zo.

De pagina met achtergrondtaken geeft voor de synchronisatie en de downloads hetzelfde antwoord: **{{label backgroundJobs.page.source.weather}}**. Zie [achtergrondtaken](../../data/background-jobs/).

## Twee manieren om in te loggen

- **OAuth** is de gebruikelijke manier. Je logt in op de eigen pagina van intervals.icu, Veloq vraagt leestoegang tot je activiteiten, welzijn, agenda en instellingen, en vraagt om schrijftoegang tot activiteiten wanneer de eerste opname wil uploaden, en om schrijftoegang tot de agenda wanneer je **{{label planExchange.switch}}** aanzet. Bij het inloggen vraagt het alleen om leestoegang. De uitwisseling loopt via een kleine relay die het geheim van de app vasthoudt en niets van jouw gegevens. Daardoor kan intervals.icu meldingen naar de telefoon pushen.
- **Een API-sleutel** is een sleutel die je kopieert uit je intervals.icu-instellingen. Veloq controleert hem bij intervals.icu voordat hij hem bewaart. Hij kan geen pushmeldingen ontvangen.

Open de bron in je lijst **{{label sources.title}}** om van de ene naar de andere te wisselen. Welke je gebruikte staat op de pagina van de bron.

{{gallery source-detail intervals}}

## Als je daar een activiteit verwijdert

Een activiteit die je op intervals.icu verwijdert, is bij de volgende synchronisatie van de telefoon verdwenen, tenzij een andere bron haar ook heeft. Veloq bewaart er een geschiedenisregel voor met haar naam, sport, start, afstand en de reden dat ze verdween. De regel blijft staan nadat de activiteit weg is.

## Eraf halen

intervals.icu verwijderen laat elke activiteit en elk cijfer staan dat het bracht. Een OAuth-aanmelding wordt ook bij intervals.icu beëindigd, waardoor elke andere telefoon met hetzelfde account wordt uitgelogd. Zie [een bron verwijderen](../removing-a-source/).

Voor wat een bron geeft dat de andere niet geven, zie [wat werkt zonder intervals.icu](../advanced/without-intervals-icu/).
