---
title: "intervals.icu"
description: "Co przynosi logowanie do intervals.icu, jak pozostaje aktualne i OAuth wobec klucza API."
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

intervals.icu to źródło, w którym jest najwięcej. Veloq nie ma własnego konta ani serwera, który trzymałby twój trening: logowanie łączy bibliotekę na twoim telefonie z twoim kontem intervals.icu, a aktywności są kopiowane na telefon.

## Co przynosi

Aktywności, samopoczucie, kondycję i formę, kalendarz treningowy oraz twój profil i strefy. Kalendarz jest czytany w całości i trzymany na telefonie. Co Veloq może do niego odesłać i kiedy, jest na stronie [wymiany planów](../exchanging-plans/). Kondycja, zmęczenie, forma i eFTP to liczby, które liczy intervals.icu, więc bez niego zostają puste. Nowe aktywności przychodzą, gdy intervals.icu je wypycha, co wymaga logowania przez OAuth.

## Pogoda

Temperatura, odczuwalna temperatura i wiatr na aktywności to pogoda, którą intervals.icu trzyma dla niej. intervals.icu przysyła je razem z aktywnością, a Veloq kopiuje je razem z resztą. Veloq nie pyta żadnej usługi pogodowej i nie wysyła pozycji ani czasu, żeby ją dostać. Aktywność, dla której intervals.icu nie trzyma pogody, jej nie pokazuje.

Na aktywności karta Warunki czyta **{{label activity.stats.weatherFromIntervals}}**, gdy temperatura jest z intervals.icu. Temperatura oznaczona jako z twojego urządzenia to własny czujnik nagrania i karta tak ją nazywa.

Strona zadań w tle daje tę samą odpowiedź dla synchronizacji i pobierań: **{{label backgroundJobs.page.source.weather}}**. Zobacz [zadania w tle](../../data/background-jobs/).

## Dwa sposoby logowania

- **OAuth** to zwykły sposób. Logujesz się na własnej stronie intervals.icu, Veloq prosi o dostęp do odczytu twoich aktywności, samopoczucia, kalendarza i ustawień, a o dostęp do zapisu aktywności prosi, gdy pierwsze nagranie chce się wysłać, a o dostęp do zapisu kalendarza, gdy włączysz **{{label planExchange.switch}}**. Przy logowaniu prosi tylko o odczyt. Wymiana idzie przez mały przekaźnik, który trzyma sekret aplikacji i żadnych twoich danych. Pozwala intervals.icu wysyłać alerty push na telefon.
- **Klucz API** to klucz, który kopiujesz z ustawień intervals.icu. Veloq sprawdza go w intervals.icu, zanim go zachowa. Nie może odbierać alertów push.

Otwórz źródło z listy **{{label sources.title}}**, żeby przełączyć z jednego na drugi. Którego użyłeś, pokazuje strona źródła.

{{gallery source-detail intervals}}

## Gdy usuniesz tam aktywność

Aktywność, którą usuniesz w intervals.icu, znika z telefonu przy następnej synchronizacji, chyba że ma ją też inne źródło. Veloq zachowuje dla niej wpis historii z nazwą, sportem, początkiem, dystansem i powodem, dla którego zniknęła. Wpis zostaje po tym, jak aktywności już nie ma.

## Zdejmowanie

Usunięcie intervals.icu zachowuje każdą aktywność i liczbę, którą przyniosło. Logowanie OAuth jest też kończone w intervals.icu, co wylogowuje każdy inny telefon korzystający z tego samego konta. Zobacz [usuwanie źródła](../removing-a-source/).

O tym, co źródło daje, a inne nie, zobacz [co działa bez intervals.icu](../advanced/without-intervals-icu/).
