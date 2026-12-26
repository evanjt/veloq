---
title: Eine Aktivität bearbeiten
description: Name, Sportart und Anstrengung ändern, Labels hinzufügen, exportieren, eine Aktivität auf der Heatmap ausblenden, und was auf deinem Telefon bleibt.
sidebar:
  order: 6
translatedFrom: f172cea0b198402b0cb215bc0fb1505812fb0bcc
claims:
  - says: Edit details changes the name, sport, description and effort, and the changes stay on the phone and are never sent to the source.
    proof: src/features/activity/lib/activityEdit.ts
  - says: The edit sheet shows the day the activity was last edited, and lists each edit with what it was and who made it.
    proof: src/features/activity/screens/ActivityEditSheet.tsx
  - says: A name takes up to 200 characters and a description up to 10,000.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/activity/edits.rs
  - says: A label takes up to 40 characters, an activity carries up to 20, and case does not matter.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/activity/labels.rs
  - says: GPX needs a track, FIT needs a track, recorded samples or strength sets, and JSON and CSV need strength sets.
    proof: src/features/activity/lib/activityExportAvailability.ts
  - says: Hiding an activity from the heatmap leaves it in lists, totals and sections.
    proof: src/features/activity/components/ActivityOverflowMenu.tsx
  - says: There is no way to delete a single activity on the phone outside Debug mode.
    proof: src/features/activity/components/ActivityOverflowMenu.tsx
---

Alles hier beginnt im Menü **Weitere Optionen** der Aktivität. Es enthält Bearbeiten, Labels, Export, Abschnitt erstellen, auf der Heatmap ausblenden und einen Link zur Aktivität auf intervals.icu, wenn intervals.icu sie benannt hat.

{{walk activity-more-options}}

## Details bearbeiten

Du kannst Name, Sportart, Beschreibung und Anstrengung ändern, die Anstrengung von 1 bis 10. Ein Name darf bis zu 200 Zeichen lang sein, eine Beschreibung bis zu 10.000.

Deine Änderungen bleiben auf diesem Telefon. Sie überstehen eine Synchronisierung und werden nie an die Quelle zurückgeschickt. Ein Feld, das du so lässt wie in der Quelle, folgt weiter der Quelle: Eine Umbenennung auf intervals.icu erreicht also auch eine Aktivität, deren Namen du nicht angefasst hast. **Original wiederherstellen** macht deine Änderung rückgängig.

Das Blatt zeigt den Tag, an dem du die Aktivität zuletzt geändert hast. Eine Sportart, die ein gekoppelter Lift-Satz gesetzt hat, ist mit **durch Kopplung gesetzt** markiert, damit du siehst, dass sie nicht deine Wahl war. Unter dem Formular listet **Änderungen** jede Bearbeitung mit dem, was sie war, und wer sie gemacht hat: du, ein verknüpfter Computer oder eine Kopplung.

{{walk activity-edit}}

## Labels

Tippe ein Label ein oder wähle eines, das die Bibliothek schon hat. Sie gehören dir, liegen auf diesem Telefon und erscheinen als Chips in den Filtern des Feeds. Ein Label darf bis zu 40 Zeichen lang sein, eine Aktivität kann bis zu 20 tragen, und die Groß- und Kleinschreibung spielt keine Rolle. Tags von intervals.icu werden nicht als Labels eingelesen.

{{walk activity-labels}}

Ein Label in der ganzen Bibliothek umzubenennen oder zu entfernen geht nur über Veloq Connect, die Seite, die du von einem Computer aus erreichst. Siehe [Connect](../../connect/).

## Export

Eine Aktivität lässt sich speichern als:

| Format | Braucht |
|---|---|
| GPX | eine Strecke |
| FIT | eine Strecke, aufgezeichnete Messwerte oder Kraftsätze |
| JSON, CSV | Kraftsätze |

Ein Format, das die Aktivität nicht erzeugen kann, ist ausgegraut, mit dem Grund daneben.

{{walk activity-export}}

## Einen Abschnitt erstellen

**Abschnitt erstellen** bringt die Aktivität auf die Karte: Tippe dorthin, wo der Abschnitt beginnt, tippe dorthin, wo er endet, und speichere. Siehe [Routen und Abschnitte](../../routes-and-sections/).

## Auf der Heatmap ausblenden

Blendest du eine Aktivität auf der Heatmap aus, bleibt sie in deinen Listen, deinen Summen und deinen Abschnitten. Nur das Leuchten lässt sie aus. Unter Einstellungen, dann Karten, siehst du, was du ausgeblendet hast, jeweils mit einer Schaltfläche, um es wieder einzublenden.

{{walk settings-maps}}

## Löschen

Es gibt in der App keine Löschfunktion für eine einzelne Aktivität, auch nicht über einen verknüpften Computer. Es gibt nur: eine Aktivität auf der Heatmap ausblenden, sie aus einer Route herauslassen und die ganze Bibliothek löschen. Siehe [Löschen](../../backup-and-privacy/deleting/).
