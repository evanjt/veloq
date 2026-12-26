---
title: Manieren om binnen te komen
description: Elke manier om je activiteiten in Veloq te krijgen, en wat elk oplevert.
sidebar:
  order: 2
translatedFrom: fb7bf0d474c955f6b7dcf59472edf68f25cf8281
claims:
  - says: The first screen offers the demo, recording on the phone, intervals.icu, a Garmin key, starting without an account and, on a phone with one, the health store, and under "Other ways in" a restore, connecting both, importing from a computer, signing up and an API key.
    proof: src/features/auth/screens/LoginScreen.tsx
  - says: Setting up both signs in with intervals.icu first and then opens a sheet for the Garmin key, which can be skipped, and the key is added beside the intervals.icu sign-in.
    proof: src/features/auth/components/GarminSetupHost.tsx
  - says: Starting without an account opens a library filled from files, and wipes nothing already on the phone.
    proof: src/shared/app/AuthStore.ts#enterFilesMode
  - says: An API key is checked with intervals.icu before it is kept.
    proof: src/features/auth/hooks/useApiKeyLogin.ts
  - says: Signing in with intervals.icu asks for read access to activities, wellness, the calendar and settings, and asks for write access to activities when the first recording wants to upload.
    proof: src/features/auth/constants.ts
  - says: Signing in to an account over a library with the same identity adopts it, and signing out keeps the library on the phone.
    proof: src/features/auth/lib/accountChange.ts
  - says: Import takes FIT, GPX and TCX files, each also gzipped, and skips files already in the library.
    proof: modules/veloqrs/rust/veloq-import/src/walk.rs
  - says: Inside a folder or an archive, import opens zip, 7z and tar archives and gzip, bzip2, xz and Zstandard files, nested in each other, and knows each by its first bytes when its name is wrong.
    proof: modules/veloqrs/rust/veloq-import/src/walk.rs#READABLE
  - says: One pick takes files and archives together, and the picker, a file shared or opened into the app, and Connect all offer what the import reads from the same table.
    proof: src/shared/native/readable.ts
---

Het eerste scherm leidt met **{{label login.tryDemo}}**, een voorbeeldbibliotheek die niets bewaart, en biedt dan meerdere deuren. Ze komen allemaal op dezelfde plek uit, een bibliotheek op je telefoon, en verschillen in wat hem bijgevuld houdt. Je kunt later meer bronnen toevoegen, dus de eerste keuze is geen huwelijk.

## De starts

**{{label login.startRecord}}** opent een lege bibliotheek op het opnamescherm. Er is geen account voor nodig en elke opname blijft op de telefoon.

**{{label login.loginWithIntervals}}** is die met het meeste erin. Nieuwe activiteiten komen vanzelf binnen, met je welzijnscijfers, de geplande agenda en de eigen cijfers van intervals.icu. Veloq vraagt leestoegang tot je activiteiten, welzijn, agenda en instellingen, en vraagt pas opnieuw om schrijftoegang wanneer de eerste opname wil uploaden. De code-uitwisseling loopt via `auth.veloq.fit`, een kleine relay die het geheim van de app vasthoudt en niets van jouw gegevens. Er is een netwerk voor nodig. Nog geen account? **{{label login.createAccount}}** opent de aanmeldpagina van intervals.icu.

**{{label login.startWithoutAccount}}** is die waarvoor je je nergens hoeft aan te melden. Hij opent een lege bibliotheek en brengt je naar de bestandsimport, zodat je kunt binnenhalen wat je al hebt. Alles op je telefoon werkt vanaf daar: secties, routes, fitness, back-ups en opnemen. Wat je opgeeft is het automatisch binnenkomen van nieuwe activiteiten, want niets voedt de bibliotheek.

**{{label login.startGarmin}}** opent een blad dat je naar de sleutelpagina van Garmin brengt en daarna de sleutel aanneemt die je plakt. Er is geen intervals.icu-account voor nodig: Garmin stuurt je activiteiten en welzijnsgegevens, en Veloq kijkt naar nieuwe als de app opent.

Onder elke knop staat wat die start brengt en wanneer hij waarschuwt, zodat je kiest met de afweging voor je neus. Veloq heeft geen eigen account: je kunt later elke bron toevoegen of weghalen, en je bibliotheek blijft.

De start met de gezondheidsopslag wordt getoond op een telefoon die er een heeft. Hij opent de bibliotheek en vraagt daarna om toegang tot die opslag.

## Garmin en intervals.icu samen

**{{label login.startBoth}}** logt in met intervals.icu en opent daarna het Garmin-sleutelblad. De sleutel komt naast de intervals.icu-aanmelding en vervangt die nooit, dus de pushmeldingen en agenda van intervals.icu blijven aan. **{{label login.garminSheetSkip}}** laat Garmin voor later, en de Garmin-koppeling onder Bronnen voegt hem toe wanneer je maar wilt.

| Gegevens | intervals.icu | Garmin-sleutel | Beide |
| --- | --- | --- | --- |
| Activiteiten | {{label login.compareKindActivities}} | {{label login.compareKindActivities}} | {{label login.compareKindActivities}} |
| Welzijn | {{label login.compareKindWellness}} | {{label login.compareKindWellness}} | {{label login.compareKindWellness}} |
| Agenda | {{label login.compareKindCalendar}} | geen | {{label login.compareKindCalendar}} |
| Meldingen | {{label login.compareNotifyPush}} | {{label login.compareNotifyOnOpen}} | {{label login.compareNotifyPush}} |

## Bestanden binnenhalen

Starten zonder account brengt je bij **{{label importCollection.title}}**, dat je ook bereikt vanuit Instellingen, onder **{{label settings.groupKeeps}}**.

{{walk settings-import}}

Het neemt FIT-, GPX- en TCX-bestanden aan, elk ook gezipt met gzip, en archieven ervan, alles in één keuze, of een hele map. In een map of archief opent het zip-, 7z- en tar-archieven en gzip-, bzip2-, xz- en Zstandard-bestanden, zelfs in elkaar genest, en het gaat af op wat een bestand bevat als de naam het mis heeft. Bestanden die al in de bibliotheek staan worden overgeslagen. Veloq leest ook exports van een heel account. Een bestand dat met Veloq wordt gedeeld of vanuit een andere app erin wordt geopend, gaat op dezelfde manier, in welk archief het ook komt.

## Vanaf een computer

**{{label login.importFromComputer}}**, onder **{{label login.otherWays}}**, start ook zonder account, maar opent **{{label remoteLink.title}}**: een manier om de browser van een computer aan de telefoon te koppelen en activiteiten over te sturen. De pagina daarvoor staat onder [Connect](../../connect/).

{{walk settings-linked-devices}}

## Andere manieren om in te loggen

Onder **{{label login.otherWays}}** staan het herstel en de sleutel, naast **{{label login.startBoth}}**, de computerimport en **{{label login.createAccount}}**:

{{walk sign-in-other-ways}}

- **{{label backup.restoreFromBackup}}** haalt een bibliotheek terug uit een Veloq-back-up. Zie [back-up en privacy](../../data/).
- **{{label login.useApiKey}}** logt in bij intervals.icu met een sleutel die je kopieert uit de ontwikkelaarsinstellingen. Veloq controleert hem bij intervals.icu voordat hij hem bewaart. Het is de weg naar binnen als OAuth niet wil werken, tegen één prijs: geen pushmeldingen.

Een telefoon zonder gezondheidsopslag krijgt geen start met de gezondheidsopslag. Voeg Health Connect of Apple Health daarna toe via **{{label settings.account}}**.

## Al een bibliotheek?

Uitloggen laat je bibliotheek op de telefoon staan, en opnieuw inloggen met hetzelfde account pakt hem op waar hij was.
