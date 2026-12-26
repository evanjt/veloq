---
title: Wat werkt zonder intervals.icu
description: Wat elke manier van inloggen kan, en wat een intervals.icu-account nodig heeft.
sidebar:
  order: 3
translatedFrom: 062380e143bee7311faf881a1c2b60d69dbbc629
claims:
  - says: Each way of signing in is one of intervals.icu with OAuth, intervals.icu with an API key, a Garmin key, imported files alone, or the demo.
    proof: src/shared/app/source/index.ts#SOURCES
  - says: Only the intervals.icu sign-ins have pages of their own to send you to.
    proof: src/shared/app/source/index.ts#links
  - says: A push token is registered only with an OAuth sign-in, since the server proves the athlete with an OAuth token alone.
    proof: src/shared/app/source/index.ts#remotePush
  - says: The phone announces an activity that arrives without your action where a source delivers activities in the background, which is an intervals.icu push or a Garmin pull.
    proof: src/shared/app/source/index.ts#localNotify
  - says: An OAuth grant carries scopes, so writing needs a write scope it may lack.
    proof: src/shared/app/source/index.ts#scoped
  - says: A new recording stays on the device when no credential that can upload is held, when the grant has no write permission, or when you turned automatic upload off.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/recording_destination.rs#FfiKeptReason
  - says: Soreness, fatigue, stress, mood and motivation come from intervals.icu alone, and fitness, fatigue, form and eFTP come from intervals.icu alone, blank without it.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/wellness_resolve.rs#PRECEDENCE
  - says: A library of imported files has no account, no credential and no connector.
    proof: src/shared/app/source/index.ts#files
---

Je hebt geen intervals.icu-account nodig om Veloq te gebruiken. De bibliotheek staat op de telefoon, en een Garmin-sleutel, activiteitenbestanden, activiteiten die je opneemt en de eigen gezondheidsopslag van de telefoon kunnen haar elk vullen. Wat zonder account verandert, is wat het account voor je deed.

## Wat elke weg naar binnen kan

| | Opent eigen pagina's | Pushmeldingen | Activiteiten gemeld bij aankomst | Schrijven vraagt een scope |
|---|---|---|---|---|
| {{label settings.authOAuth}} | {{fact sources.oauth.sitePages}} | {{fact sources.oauth.remotePush}} | {{fact sources.oauth.localNotify}} | {{fact sources.oauth.scoped}} |
| {{label settings.authApiKey}} | {{fact sources.apiKey.sitePages}} | {{fact sources.apiKey.remotePush}} | {{fact sources.apiKey.localNotify}} | {{fact sources.apiKey.scoped}} |
| {{label settings.authGarmin}} | {{fact sources.garmin.sitePages}} | {{fact sources.garmin.remotePush}} | {{fact sources.garmin.localNotify}} | {{fact sources.garmin.scoped}} |
| {{label filesSource.authLabel}} | {{fact sources.files.sitePages}} | {{fact sources.files.remotePush}} | {{fact sources.files.localNotify}} | {{fact sources.files.scoped}} |
| {{label settings.authDemo}} | {{fact sources.demo.sitePages}} | {{fact sources.demo.remotePush}} | {{fact sources.demo.localNotify}} | {{fact sources.demo.scoped}} |

De tabel wordt gelezen uit de code wanneer deze site wordt gebouwd.

Elke bron die je hebt is een rij op de accountpagina. Een Garmin-sleutel alleen ziet er zo uit, met de andere wegen naar binnen nog toe te voegen:

{{gallery sources-list added-source}}

## Garmin en intervals.icu samen

Beide kunnen tegelijk verbonden zijn, vanaf het eerste scherm met **{{label login.startBoth}}** of later vanuit de Garmin-connector. De Garmin-sleutel wordt naast de intervals.icu-aanmelding toegevoegd en vervangt die nooit. Van welke bron elk soort cijfer wordt geprobeerd, en in welke volgorde, staat in [welk cijfer wint](../which-figure-wins/).

Met beide verbonden is de intervals.icu-push het alarm, en de Garmin-ronde vult activiteiten aan die nog niet zijn aangekomen. Het eerste scherm toont wat elke start oplevert.

## Wat het betekent

- **Pagina's.** Alleen de twee intervals.icu-aanmeldingen hebben een eigen site om je naartoe te sturen. Een Garmin-sleutel, bestanden en de demo hebben er geen.
- **Push.** Pushmeldingen vragen een OAuth-aanmelding, omdat de server alleen met een OAuth-token bewijst wie je bent. Een API-sleutel kan er geen registreren.
- **Activiteiten gemeld.** Waar een bron activiteiten op de achtergrond aflevert, meldt de telefoon zelf een nieuwe. Dat is een intervals.icu-push, die een OAuth-aanmelding heeft en een API-sleutel niet, of een Garmin-ronde. Er is geen token voor nodig.
- **Schrijven.** Een OAuth-aanmelding draagt scopes, dus een activiteit omhoog sturen vraagt een schrijf-scope die je misschien niet hebt gegeven.

## Opnemen zonder account

Een activiteit die je opneemt wordt op de telefoon bewaard, waarmee je ook bent ingelogd. Ze gaat alleen naar intervals.icu als er een inloggegeven is dat kan uploaden, de toestemming schrijven toestaat en automatisch uploaden aan staat. Anders blijft ze op het apparaat. Hoe uploads opnieuw proberen staat in [hoe synchroniseren werkt](../how-sync-works/).

## Cijfers

Zonder intervals.icu zijn belasting, fitness, vermoeidheid, vorm, oploopsnelheid en eFTP leeg. Zie [welk cijfer wint](../which-figure-wins/). De vijf zelfgemelde waarden (spierpijn, vermoeidheid, stress, stemming en motivatie) hebben geen andere bron, dus een dag toont er geen van. [Van wie het cijfer is](../../../fitness/whose-number-it-is/) somt op wat een bibliotheek zonder intervals.icu nog wel toont.

## Wat hetzelfde blijft

Routes en secties, de kaart en de grafieken worden op de telefoon berekend uit de activiteiten in de bibliotheek, dus ze hangen er niet van af waar de activiteiten vandaan kwamen.
