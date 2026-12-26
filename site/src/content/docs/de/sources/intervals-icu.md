---
title: intervals.icu
description: Was die Anmeldung mit intervals.icu bringt, wie es aktuell bleibt und OAuth im Vergleich zu einem API-Schlüssel.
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

intervals.icu ist die Quelle mit dem größten Umfang. Veloq hat kein eigenes Konto und keinen Server, der dein Training speichert: Die Anmeldung verbindet die Bibliothek auf deinem Telefon mit deinem intervals.icu-Konto, und die Aktivitäten werden auf das Telefon kopiert.

## Was es bringt

Aktivitäten, Wellness, Fitness und Form, den Trainingskalender sowie dein Profil und deine Zonen. Der Kalender wird ganz gelesen und auf dem Telefon behalten. Was Veloq dorthin zurücksenden kann und wann, steht unter [Pläne austauschen](../exchanging-plans/). Fitness, Ermüdung, Form und eFTP sind Werte, die intervals.icu berechnet, deshalb bleiben sie ohne intervals.icu leer. Neue Aktivitäten kommen an, wenn intervals.icu sie schickt, was die OAuth-Anmeldung braucht.

## Wetter

Die Temperatur, die gefühlte Temperatur und der Wind bei einer Aktivität sind das Wetter, das intervals.icu für sie hat. intervals.icu schickt es mit der Aktivität, und Veloq kopiert es mit dem Rest auf dein Telefon. Veloq fragt keinen Wetterdienst ab und schickt weder Position noch Zeit, um eines zu bekommen. Bei einer Aktivität, für die intervals.icu kein Wetter hat, wird keines gezeigt.

Bei einer Aktivität zeigt die Zeile der Temperatur **{{label activity.stats.weatherFromIntervals}}**, wenn die Temperatur von intervals.icu stammt. Eine Temperatur, die als die deines Geräts gekennzeichnet ist, stammt vom eigenen Sensor der Aufzeichnung, und die Karte benennt sie entsprechend.

Die Seite der Hintergrundaufgaben gibt für die Synchronisation und die Downloads dieselbe Antwort: **{{label backgroundJobs.page.source.weather}}**. Siehe [Hintergrundaufgaben](../../data/background-jobs/).

## Zwei Arten, sich anzumelden

- **OAuth** ist der übliche Weg. Du meldest dich auf der eigenen Seite von intervals.icu an, Veloq bittet um Lesezugriff auf deine Aktivitäten, Wellness, den Kalender und die Einstellungen und bittet um Schreibzugriff auf Aktivitäten, wenn die erste Aufzeichnung hochgeladen werden soll, und um Schreibzugriff auf den Kalender, wenn du **{{label planExchange.switch}}** einschaltest. Bei der Anmeldung selbst wird nur Lesezugriff erbeten. Der Austausch läuft über ein kleines Relay, das das Geheimnis der App aufbewahrt und keine Daten von dir. Damit kann intervals.icu Benachrichtigungen an das Telefon schicken.
- **Ein API-Schlüssel** ist ein Schlüssel, den du aus deinen intervals.icu-Einstellungen kopierst. Veloq prüft ihn bei intervals.icu, bevor es ihn behält. Er kann keine Push-Benachrichtigungen empfangen.

Öffne die Quelle in deiner Liste **{{label sources.title}}**, um von einem zum anderen zu wechseln. Welchen du nutzt, steht auf der Seite der Quelle.

{{gallery source-detail intervals}}

## Entfernen

Wenn du intervals.icu entfernst, bleiben alle Aktivitäten und Werte, die es gebracht hat. Eine OAuth-Anmeldung wird außerdem bei intervals.icu beendet, wodurch jedes andere Telefon abgemeldet wird, das dasselbe Konto benutzt. Siehe [eine Quelle entfernen](../removing-a-source/).

Was eine Quelle bietet, das die anderen nicht bieten, steht unter [was ohne intervals.icu funktioniert](../advanced/without-intervals-icu/).
