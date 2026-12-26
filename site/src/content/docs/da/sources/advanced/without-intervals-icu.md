---
title: Hvad der virker uden intervals.icu
description: Hvad hver måde at logge ind på kan, og hvad der kræver en intervals.icu-konto.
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

Du har ikke brug for en intervals.icu-konto for at bruge Veloq. Biblioteket ligger på telefonen, og en Garmin-nøgle, aktivitetsfiler, aktiviteter, du optager, og telefonens eget sundhedslager kan hver fylde det. Det, der ændrer sig uden en konto, er det, kontoen gjorde for dig.

## Hvad hver vej ind kan

| | Åbner sine egne sider | Push-notifikationer | Aktiviteter meldt, når de ankommer | Skrivning kræver et omfang |
|---|---|---|---|---|
| {{label settings.authOAuth}} | {{fact sources.oauth.sitePages}} | {{fact sources.oauth.remotePush}} | {{fact sources.oauth.localNotify}} | {{fact sources.oauth.scoped}} |
| {{label settings.authApiKey}} | {{fact sources.apiKey.sitePages}} | {{fact sources.apiKey.remotePush}} | {{fact sources.apiKey.localNotify}} | {{fact sources.apiKey.scoped}} |
| {{label settings.authGarmin}} | {{fact sources.garmin.sitePages}} | {{fact sources.garmin.remotePush}} | {{fact sources.garmin.localNotify}} | {{fact sources.garmin.scoped}} |
| {{label filesSource.authLabel}} | {{fact sources.files.sitePages}} | {{fact sources.files.remotePush}} | {{fact sources.files.localNotify}} | {{fact sources.files.scoped}} |
| {{label settings.authDemo}} | {{fact sources.demo.sitePages}} | {{fact sources.demo.remotePush}} | {{fact sources.demo.localNotify}} | {{fact sources.demo.scoped}} |

Tabellen læses fra koden, når dette site bygges.

Hver kilde, du har, er en række på kontosiden. En Garmin-nøgle alene ser sådan ud, med de andre veje ind til at tilføje:

{{gallery sources-list added-source}}

## Garmin og intervals.icu sammen

Begge kan tilsluttes på én gang, fra den første skærm med **{{label login.startBoth}}** eller senere fra Garmin-connectoren. Garmin-nøglen tilføjes ved siden af intervals.icu-loginet og erstatter det aldrig. Hvilken kilde hver slags tal prøves fra, i rækkefølge, står i [hvilket tal vinder](../which-figure-wins/).

Med begge tilsluttet er intervals.icu-pushet alarmen, og Garmin-hentningen udfylder de aktiviteter, der endnu ikke er kommet. Den første skærm lister, hvad hver start giver.

## Hvad det betyder

- **Sider.** Kun de to intervals.icu-logins har et eget site at sende dig til. En Garmin-nøgle, filer og demoen har ingen.
- **Push.** Push-notifikationer kræver et OAuth-login, fordi serveren kun beviser, hvem du er, med et OAuth-token. En API-nøgle kan ikke registrere en.
- **Aktiviteter meldt.** Hvor en kilde leverer aktiviteter i baggrunden, melder telefonen selv en ny. Det er et intervals.icu-push, som et OAuth-login har, og en API-nøgle ikke har, eller en Garmin-hentning. Det kræver intet token.
- **Skrivning.** Et OAuth-login har omfang, så at sende en aktivitet op kræver et skriveomfang, du måske ikke har givet.

## At optage uden en konto

En aktivitet, du optager, gemmes på telefonen, uanset hvad du loggede ind med. Den går kun til intervals.icu, når der er en legitimation, der kan uploade, tilladelsen tillader skrivning, og automatisk upload er slået til. Ellers bliver den på enheden. Hvordan uploads prøves igen, står i [sådan virker synkronisering](../how-sync-works/).

## Tal

Uden intervals.icu er belastning, kondition, træthed, form, stigningstakt og eFTP tomme. Se [hvilket tal vinder](../which-figure-wins/). De fem selvrapporterede værdier (ømhed, træthed, stress, humør og motivation) har ingen anden kilde, så en dag viser ingen af dem. [Hvis tal det er](../../../fitness/whose-number-it-is/) lister, hvad et bibliotek uden intervals.icu stadig viser.

## Hvad der forbliver det samme

Ruter og strækninger, kortet og diagrammerne regnes ud på telefonen ud fra aktiviteterne i biblioteket, så de afhænger ikke af, hvor aktiviteterne kom fra.
