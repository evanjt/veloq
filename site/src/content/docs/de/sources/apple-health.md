---
title: Apple Health
description: Workouts und, wenn du willst, Wellness aus Apple Health auf einem iPhone holen.
sidebar:
  order: 4
translatedFrom: e5ea618d47ceff88c34710ab6724b2ed0a75d191
claims:
  - says: Apple Health brings activities and wellness from the health store on the phone.
    proof: src/features/settings/components/AddSourceSheet.tsx#DETAIL_KEY
  - says: Veloq reads from Apple Health and writes nothing to it.
    proof: src/features/health/lib/appleHealthAvailable.ts
  - says: Wellness from Apple Health is a switch of its own, which reads resting heart rate, HRV, sleep, body weight and steps into your wellness days.
    proof: src/features/settings/components/SourcesList.tsx#wellnessDescription
  - says: Deleting a workout in the health app removes it from Veloq unless you have added to it.
    proof: src/features/settings/components/SourcesList.tsx#healthDeleteRemoves
  - says: Adding Apple Health asks first whether sealed copies of its data may go to the backup storage you chose.
    proof: src/features/settings/lib/autobackup/healthNotice.ts
  - says: Apple Health is ranked among the wellness sources after intervals.icu, Garmin and Health Connect.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/wellness_resolve.rs#PRECEDENCE
---

Auf einem iPhone ist Apple Health eine eigene Quelle. Es enthält Workouts von deiner Uhr und aus anderen Apps, und Veloq liest sie mit ihren Routen, ihrer Herzfrequenz, Leistung, Trittfrequenz, Geschwindigkeit und Distanz in die Bibliothek ein.

## Hinzufügen

Füge Apple Health über die Liste der Quellen auf deiner Kontoseite hinzu. Veloq fragt, bevor es das Telefon fragt: Versiegelte Kopien deiner Apple-Health-Daten können in den Backup-Speicher gehen, den du gewählt hast, und nichts dort ist ohne deinen Backup-Schlüssel lesbar. Dann fragt das Telefon, welche Arten von Daten geteilt werden sollen. Du kannst weniger erlauben, und Veloq liest nur, was du erlaubst.

## Wellness ist ein zweiter Schalter

Workouts kommen mit der Quelle. Wellness, also Ruheherzfrequenz, HRV, Schlaf, Körpergewicht und Schritte, ist ein Schalter auf der Seite der Quelle, denn viele bekommen diese Werte schon von Garmin oder intervals.icu. Ist er an, ist Apple Health eine der Quellen, aus denen ein Wellness-Tag einen Wert nehmen kann, gereiht nach intervals.icu, Garmin und Health Connect. [Welcher Wert gewinnt](../advanced/which-figure-wins/) nennt die Reihenfolge.

## Ein Workout löschen

Veloq liest nur und schreibt nichts zurück. Löschst du ein Workout in der Health-App, verschwindet es auch aus Veloq, es sei denn, du hast etwas dazugefügt. Die Quelle zu entfernen ist etwas anderes: Jedes Workout bleibt.

Siehe [Eine Quelle entfernen](../removing-a-source/).
