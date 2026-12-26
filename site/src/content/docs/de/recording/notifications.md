---
title: Benachrichtigungen
description: Die Nachrichten, die Veloq senden kann, wie du sie einschaltest und welche keinen Server brauchen.
sidebar:
  order: 7
translatedFrom: 9a6b15eca663fc088a02ec6a4f9194a01e5c5f56
claims:
  - says: The plan reminder is one notification a day for the next 14 days, none for an empty day.
    proof: src/features/settings/lib/planReminder/planReminder.ts
  - says: Finish on the Android notification of a strength workout stops it and opens its review, as Finish on the workout screen does.
    proof: src/features/recording/lib/endStrengthSession.ts
  - says: Activity notifications need a library with a source that announces a new activity, and a personal API key, files only and the demo have none.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/library/capabilities.rs
  - says: The switch is off until the athlete turns it on, and the first time shows a privacy notice.
    proof: src/i18n/locales/en-GB.json#privacyHint
  - says: Recording, interrupted-recording and rest-over notifications need only the phone's own permission.
    proof: src/features/recording/lib/liveActivity/restAlert.ts
  - says: Personal bests, faster than usual, slower than usual, fitness milestones and strength sessions have their own switches.
    proof: src/i18n/locales/en-GB.json#strengthSession
  - says: Faster and slower than usual compare the activity with the three efforts before it in its direction, none older than a number of days.
    proof: modules/veloqrs/rust/veloqrs/src/stats/trend.rs#TREND_REACH_DAYS
---

Veloq sendet ein paar Arten von Benachrichtigungen. Die meisten kannst du ausgeschaltet lassen, und einige brauchen gar nichts von uns.

## Aktivitätsbenachrichtigungen einschalten

Öffne **{{label navigation.settings}}**, dann **{{label notifications.settings.title}}** unter **{{label settings.groupCollects}}**.

{{walk settings-notifications}}

Wähle **{{label notifications.settings.enable}}**. Bei einer Quelle, die Meldungen schickt, kommt zuerst der Datenschutzhinweis, und danach fragt das Telefon nach seiner eigenen Erlaubnis. Sechs weitere Schalter, **{{label notifications.settings.sectionPr}}**, **{{label notifications.settings.fasterThanUsual}}**, **{{label notifications.settings.fitnessMilestone}}**, **{{label notifications.settings.slowerThanUsual}}**, **{{label notifications.settings.newSection}}** und **{{label notifications.settings.strengthSession}}**, legen fest, welche Funde eine Nachricht wert sind. Eine Art, die aus ist, fällt auf den schlichten Aktivitätseintrag zurück.

Schneller und langsamer als üblich vergleichen die Aktivität mit den drei Versuchen davor auf derselben Route oder demselben Abschnitt, in derselben Richtung. Ein Versuch, der mehr als {{fact routes.trendReachDays}} Tage älter ist als die Aktivität, zählt nicht mit. Nach einer langen Pause, wenn weniger als drei Versuche zum Vergleichen übrig sind, kommt deshalb keine solche Nachricht.

Benachrichtigungen brauchen eine intervals.icu-Anmeldung über OAuth oder eine Garmin-Verbindung. Ein persönlicher API-Schlüssel, eine Bibliothek nur aus Dateien und die Demo haben keine, und der Bildschirm sagt dir, was auf dich zutrifft.

## Die, die keinen Schalter brauchen

Sie brauchen nur die eigene Erlaubnis des Telefons, und es ist kein Server beteiligt:

- **Aufzeichnung läuft.** Die Android-Benachrichtigung oder die Live Activity auf dem iPhone, während du aufzeichnest. Drücke darauf, um zurück zur Aufzeichnung zu gelangen. Unter Android hat eine Aktivität Pause, Runde und Beenden, und eine Krafteinheit hat Beenden, das sie stoppt und die Auswertung öffnet.
- **Aufzeichnung unterbrochen.** Wenn Android Veloq während einer Aktivität schließt, bietet eine Benachrichtigung an, sie fortzusetzen.
- **Pause vorbei.** In einer Krafteinheit, wenn eine Pause endet, mit dem nächsten Satz.
- **Heute geplant.** Die tägliche Planerinnerung, aus, bis du sie unter **{{label planReminder.switch}}** auf der Seite **{{label planReminder.pageTitle}}** einschaltest. Sie nennt die für den Tag geplanten Einheiten und Rennen und schweigt an einem leeren Tag. Das Telefon hält die nächsten 14 Tage davon bereit. Öffnest du Veloq 14 Tage lang nicht, hören sie also auf, bis du es wieder tust. Sie kommt unter **{{label planReminder.channelName}}** an. Mehr unter [Dein Training planen](../../fitness/planning/).

## Was gesendet wird, um eine zu erzeugen

Für eine Aktivitätsbenachrichtigung werden das Push-Token des Telefons, deine Athleten-ID und ein vom Telefon erzeugter Schlüssel für begrenzte Zeit auf unserem Server gespeichert. Der Push enthält die Ereignisart und die IDs, versiegelt unter diesem Schlüssel, nie den Satz. Die Unternehmen, die ihn zustellen, sehen, dass einer gesendet wurde, nicht für wen und nicht zu welcher Aktivität. Der Satz wird auf dem Telefon aus deiner eigenen Bibliothek gebaut. [Benachrichtigungen und was sie senden](../advanced/notification-payloads/) ist die vollständige Darstellung.
