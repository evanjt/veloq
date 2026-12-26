---
title: Health Connect
description: Trainings und Wellnesswerte aus den Apps auf einem Android-Telefon über Health Connect übernehmen.
sidebar:
  order: 5
translatedFrom: 0824fc0c0f65880eb2a9f2b6297346ee99cad2bd
claims:
  - says: Health Connect brings activities and wellness from apps on the phone.
    proof: src/features/settings/components/AddSourceSheet.tsx#DETAIL_KEY
  - says: Health Connect shares the last 30 days with Veloq unless past data is allowed, and the source's page says so.
    proof: src/i18n/locales/en-GB.json#historyLimit
  - says: The history grant is changed in the phone's settings, and Veloq reads it again when you return to the app.
    proof: src/features/settings/components/SourcesList.tsx#healthConnectHistoryHeld
  - says: Veloq declares read permissions for Health Connect and no write.
    proof: src/features/health/index.ts
  - says: Deleting a workout in the health app removes it from Veloq unless you have added to it.
    proof: src/i18n/locales/en-GB.json#healthDeleteRemoves
  - says: Health Connect is ranked among the wellness sources after intervals.icu and Garmin, and before Apple Health.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/wellness_resolve.rs#PRECEDENCE
---

Unter Android ist Health Connect der Ort, an dem die Apps auf deinem Telefon ihre Workouts und Tageswerte ablegen. Veloq liest daraus wie aus einer einzigen Quelle, sodass eine Fahrt, die eine Uhr-App oder eine Rad-App aufgezeichnet hat, ohne Konto in die Bibliothek gelangen kann.

## Hinzufügen

Füge Health Connect aus der Liste **{{label sources.title}}** auf deiner Kontoseite hinzu, mit **{{label feed.emptyLibrary.addSource}}**. Veloq fragt zuerst, ob versiegelte Kopien seiner Daten in deinen Backup-Speicher dürfen, dann fragt Android, welche Arten von Daten geteilt werden sollen. Wird der Zugriff nicht erteilt, sagt die Quellenseite das und verweist dich auf die Einstellungen des Telefons. Veloq liest nur und verlangt keine Schreibrechte.

{{gallery sources-screen held}}

## Dreißig Tage, außer du erlaubst mehr

Standardmäßig teilt Health Connect die letzten 30 Tage. Die Seite der Quelle sagt das, solange das die Grenze ist. Erlaube in den Einstellungen des Telefons ältere Daten und kehre zu Veloq zurück, das die Freigabe erneut liest, und der ältere Verlauf kommt herein.

## Jedes Lesen ist eine Aufgabe

Solange Health Connect verbunden ist, hat die Aufgabenliste unter „Synchronisierung und Downloads“ eine Zeile namens „Gesundheitsdaten werden gelesen“. Jedes Lesen ist ein Lauf in ihrem Verlauf, mit der Zahl der Aktivitäten, die es hinzugefügt, geändert oder entfernt hat. Scheitert der Wellness-Teil eines Lesens, nachdem die Workouts schon da sind, endet der Lauf als teilweise erledigt, mit seinem Grund, und die Seite der Quelle zeigt denselben Grund.

## Ein Workout löschen

Wenn du ein Workout in der Gesundheits-App löschst, verschwindet es auch aus Veloq, außer du hast etwas dazugefügt. Das Entfernen der Quelle ist etwas anderes: Jedes Workout bleibt.

## Mit anderen Quellen

Die Wellness-Werte eines Tages können aus Health Connect kommen, wenn intervals.icu und Garmin keine haben, und vor Apple Health und Dateien. Siehe [welcher Wert gewinnt](../advanced/which-figure-wins/) und [eine Quelle entfernen](../removing-a-source/).
