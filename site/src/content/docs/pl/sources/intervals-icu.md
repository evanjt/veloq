---
title: "intervals.icu"
description: "Co przynosi logowanie do intervals.icu, jak pozostaje aktualne i OAuth wobec klucza API."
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

intervals.icu to źródło, w którym jest najwięcej. Veloq nie ma własnego konta ani serwera, który trzymałby twój trening: logowanie łączy bibliotekę na twoim telefonie z twoim kontem intervals.icu, a aktywności są kopiowane na telefon.

## Co przynosi

Aktywności, samopoczucie, kondycję i formę, kalendarz treningowy oraz twój profil i strefy. Kondycja, zmęczenie, forma i eFTP to liczby, które liczy intervals.icu, więc bez niego zostają puste. Nowe aktywności przychodzą, gdy intervals.icu je wypycha, co wymaga logowania przez OAuth.

## Dwa sposoby logowania

- **OAuth** to zwykły sposób. Logujesz się na własnej stronie intervals.icu, Veloq prosi o dostęp do odczytu twoich aktywności, samopoczucia, kalendarza i ustawień, a o dostęp do zapisu prosi dopiero wtedy, gdy pierwsze nagranie chce się wysłać. Wymiana idzie przez mały przekaźnik, który trzyma sekret aplikacji i żadnych twoich danych. Pozwala intervals.icu wysyłać alerty push na telefon.
- **Klucz API** to klucz, który kopiujesz z ustawień intervals.icu. Veloq sprawdza go w intervals.icu, zanim go zachowa. Nie może odbierać alertów push.

Otwórz źródło z listy **{{label sources.title}}**, żeby przełączyć z jednego na drugi. Którego użyłeś, pokazuje strona źródła.

{{gallery source-detail intervals}}

## Gdy usuniesz tam aktywność

Aktywność, którą usuniesz w intervals.icu, znika z telefonu przy następnej synchronizacji, chyba że ma ją też inne źródło. Veloq zachowuje dla niej wpis historii z nazwą, sportem, początkiem, dystansem i powodem, dla którego zniknęła. Wpis zostaje po tym, jak aktywności już nie ma.

## Zdejmowanie

Usunięcie intervals.icu zachowuje każdą aktywność i liczbę, którą przyniosło. Logowanie OAuth jest też kończone w intervals.icu, co wylogowuje każdy inny telefon korzystający z tego samego konta. Zobacz [usuwanie źródła](../removing-a-source/).

O tym, co źródło daje, a inne nie, zobacz [co działa bez intervals.icu](../advanced/without-intervals-icu/).
