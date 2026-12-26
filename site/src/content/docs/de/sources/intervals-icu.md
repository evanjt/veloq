---
title: intervals.icu
description: Was die Anmeldung mit intervals.icu bringt, wie es aktuell bleibt und OAuth im Vergleich zu einem API-Schlüssel.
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

intervals.icu ist die Quelle mit dem größten Umfang. Veloq hat kein eigenes Konto und keinen Server, der dein Training speichert: Die Anmeldung verbindet die Bibliothek auf deinem Telefon mit deinem intervals.icu-Konto, und die Aktivitäten werden auf das Telefon kopiert.

## Was es bringt

Aktivitäten, Wellness, Fitness und Form, den Trainingskalender sowie dein Profil und deine Zonen. Fitness, Ermüdung, Form und eFTP sind Werte, die intervals.icu berechnet, deshalb bleiben sie ohne intervals.icu leer. Neue Aktivitäten kommen an, wenn intervals.icu sie schickt, was die OAuth-Anmeldung braucht.

## Zwei Arten, sich anzumelden

- **OAuth** ist der übliche Weg. Du meldest dich auf der eigenen Seite von intervals.icu an, Veloq bittet um Lesezugriff auf deine Aktivitäten, Wellness, den Kalender und die Einstellungen und bittet nur dann um Schreibzugriff, wenn die erste Aufzeichnung hochgeladen werden soll. Der Austausch läuft über ein kleines Relay, das das Geheimnis der App aufbewahrt und keine Daten von dir. Damit kann intervals.icu Benachrichtigungen an das Telefon schicken.
- **Ein API-Schlüssel** ist ein Schlüssel, den du aus deinen intervals.icu-Einstellungen kopierst. Veloq prüft ihn bei intervals.icu, bevor es ihn behält. Er kann keine Push-Benachrichtigungen empfangen.

Öffne die Quelle in deiner Liste **{{label sources.title}}**, um von einem zum anderen zu wechseln. Welchen du nutzt, steht auf der Seite der Quelle.

{{gallery source-detail intervals}}

## Entfernen

Wenn du intervals.icu entfernst, bleiben alle Aktivitäten und Werte, die es gebracht hat. Eine OAuth-Anmeldung wird außerdem bei intervals.icu beendet, wodurch jedes andere Telefon abgemeldet wird, das dasselbe Konto benutzt. Siehe [eine Quelle entfernen](../removing-a-source/).

Was eine Quelle bietet, das die anderen nicht bieten, steht unter [was ohne intervals.icu funktioniert](../advanced/without-intervals-icu/).
