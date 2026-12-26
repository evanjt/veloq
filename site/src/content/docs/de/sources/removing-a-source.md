---
title: Eine Quelle entfernen
description: Was das Entfernen einer Quelle stoppt, was es behält und das eine, was es löscht.
sidebar:
  order: 6
translatedFrom: a22c3b9e0613afdae6a3437cc92ecb9dcf9d83c3
claims:
  - says: Removing a source disables its row and stamps it rather than deleting it, so adding it back is the same row, and it touches no row of any other table.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/library/sources.rs
  - says: The removal asks once, says every activity and figure it brought stays and still counts in sections, records and the heatmap, and then lists what stops, what is hidden, what is refused and how its activities are held.
    proof: src/features/settings/lib/sourceRemoval.ts#removalLines
  - says: The things that can stop are planned workouts, search, uploads, alerts, how you felt, and weather and other activity figures.
    proof: src/features/settings/lib/sourceRemoval.ts#stoppedWords
  - says: Recordings waiting to upload are refused when intervals.icu is removed.
    proof: src/features/settings/lib/sourceRemoval.ts
  - says: Removing the Garmin source deletes the Garmin key from the phone, and removing the intervals.icu OAuth source also ends Veloq's access at intervals.icu.
    proof: src/features/settings/lib/sourceRemoval.ts#withRemovalEffects
  - says: A removed source stays in the list with its activities kept, and adding it back goes through the add sheet.
    proof: src/i18n/locales/en-GB.json#removedKeeps
---

Du kannst eine Quelle jederzeit entfernen, eine nach der anderen. Die Bibliothek liegt auf deinem Telefon, das Entfernen ändert also, was die Bibliothek weiterhin empfängt, nicht was sie schon enthält.

## Was bleibt

Jede Aktivität und jeder Wert, den die Quelle gebracht hat, bleibt und zählt weiter in deinen Abschnitten, Rekorden und der Heatmap. Wenn du intervals.icu entfernst, verschwinden deine Fahrten nicht vom Telefon, und wenn du Garmin entfernst, verschwinden deine Garmin-Fahrten ebenfalls nicht.

## Was die Bestätigung dir sagt

{{gallery source-detail intervals}}

Die Seite der Quelle hat eine Zeile, **{{label sources.remove}}**, die sie entfernt. Sie fragt einmal und listet für diese Quelle auf:

- was aufhört: geplante Workouts, Suche, Uploads, Benachrichtigungen, wie du dich gefühlt hast, und Wetter und andere Aktivitätswerte, wo sie nur von dieser Quelle kommen
- geplante Workouts ab heute, die nicht mehr gezeichnet werden, bis du intervals.icu wieder hinzufügst. Vergangene Tage behalten, was für sie geplant war, und die empfangenen Termine bleiben auf dem Telefon gespeichert
- Aufzeichnungen, die auf den Upload warten und abgelehnt werden
- wie viele Aktivitäten auch eine andere Quelle hat und wie viele in keiner anderen sind und auf dem Telefon bleiben
- das Synchronhalten des Plans, das aufhört. Deine eigenen Einträge bleiben, ebenso die schon gesendeten Termine. Auf intervals.icu wird nichts entfernt
- die Profildaten und Schwellenwerte, die sie geliefert hat, das Einzige, was gelöscht wird

Wenn du Garmin entfernst, wird auch der Schlüssel vom Telefon gelöscht. Der Schlüssel funktioniert bei Garmin weiter, bis du ihn dort löschst. Wenn du eine intervals.icu-Anmeldung über OAuth entfernst, endet auch der Zugriff von Veloq bei intervals.icu, wodurch andere Telefone, die das Konto nutzen, abgemeldet werden. Lässt sich intervals.icu nicht erreichen, um ihn zu beenden, sagt Veloq das, und du kannst den Zugriff in den Einstellungen von intervals.icu entfernen.

## Wieder hinzufügen

Eine entfernte Quelle bleibt in der Liste stehen, als entfernt markiert, mit ihren Aktivitäten. Wenn du sie auswählst, öffnet sich das Sheet zum Hinzufügen, und beim erneuten Hinzufügen wird dieselbe Zeile wiederverwendet. Garmin braucht einen neuen Schlüssel.

## Gesundheitsspeicher

Wenn du Health Connect oder Apple Health entfernst, bleiben seine Workouts erhalten. Löschst du dagegen ein Workout in der Gesundheits-App, verschwindet es aus Veloq, außer du hast etwas dazugefügt.

Eine Uhr am Kabel ist keine Quelle, die du hinzufügst oder entfernst. Schalte **{{label experimental.usbWatch.title}}** auf der Seite der experimentellen Funktionen aus, um sie zu stoppen, und was sie gebracht hat, bleibt, wie bei jeder Datei. Siehe [Eine Garmin-Uhr am Kabel](../garmin-watch-cable/).

Was jede Quelle dir bringt, steht unter [intervals.icu](../intervals-icu/), [Garmin](../garmin/), [Dateien](../files-and-whole-exports/), [Apple Health](../apple-health/) und [Health Connect](../health-connect/).
