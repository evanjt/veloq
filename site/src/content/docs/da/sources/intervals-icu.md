---
title: intervals.icu
description: Hvad det giver at logge ind med intervals.icu, hvordan det holder sig opdateret, og OAuth over for en API-nøgle.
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

intervals.icu er den kilde, der har mest i sig. Veloq har ingen konto af sig selv og ingen server, der holder din træning: login forbinder biblioteket på din telefon med din intervals.icu-konto, og aktiviteterne bliver kopieret ned på telefonen.

## Hvad den giver

Aktiviteter, wellness, fitness og form, træningskalenderen samt din profil og dine zoner. Fitness, træthed, form og eFTP er tal, intervals.icu regner ud, så de står tomme uden den. Nye aktiviteter kommer, når intervals.icu skubber dem ud, og det kræver OAuth-login.

## To måder at logge ind på

- **OAuth** er den almindelige måde. Du logger ind på intervals.icu's egen side, Veloq beder om læseadgang til dine aktiviteter, din wellness, kalender og dine indstillinger, og beder kun om skriveadgang, når den første optagelse vil uploade. Udvekslingen går gennem et lille relæ, der holder appens hemmelighed og ingen af dine data. Det lader intervals.icu sende advarsler til telefonen.
- **En API-nøgle** er en nøgle, du kopierer fra dine indstillinger på intervals.icu. Veloq tjekker den hos intervals.icu, før den gemmer den. Den kan ikke modtage push-advarsler.

Åbn kilden fra din liste **{{label sources.title}}** for at skifte fra den ene til den anden. Hvilken du brugte, står på kildens side.

{{gallery source-detail intervals}}

## Når du sletter en aktivitet dér

En aktivitet, du sletter på intervals.icu, er væk fra telefonen ved næste synkronisering, medmindre en anden kilde også har den. Veloq beholder en historikpost om den med navn, sport, start, distance og årsagen til, at den forsvandt. Posten bliver, efter at aktiviteten er væk.

## At fjerne den

Når du fjerner intervals.icu, bliver alle de aktiviteter og tal, den har hentet. Et OAuth-login afsluttes også hos intervals.icu, hvilket logger alle andre telefoner ud, der bruger samme konto. Se [at fjerne en kilde](../removing-a-source/).

Hvad en kilde giver, som de andre ikke gør, kan du læse i [hvad der virker uden intervals.icu](../advanced/without-intervals-icu/).
