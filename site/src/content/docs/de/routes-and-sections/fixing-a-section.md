---
title: Einen Abschnitt korrigieren
description: Umbenennen, kürzen, zusammenführen, ausschalten, und was jedes davon mit deinen Zeiten macht.
sidebar:
  order: 4
translatedFrom: 38f29ebf0dd98d60d80d7466f86eb6b36bf12b6c
claims:
  - says: A trim must keep at least five points of the section's line.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/sections/editing.rs#trimmed_line
  - says: A merge rebuilds the kept section's passes against its own line over the activities of both sections.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/sections/merging.rs
  - says: A merge can leave out activities that never pass over the kept line, and the preview lists them before anything is written.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/sections/merging.rs#merge_preview
  - says: A section can be switched off and back on.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/sections/editing/enabled.rs
  - says: Finding sections again leaves trimmed, accepted and switched-off sections as they are.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/sections/mod.rs#is_user_defined
---

Die Erkennung trifft die meisten Abschnitte richtig und ein paar falsch. Jede Korrektur unten kannst du selbst machen und selbst rückgängig machen.

## Umbenennen

Tippe auf **{{label sections.renameTitle}}** und gib einen Namen ein, den du wiedererkennst.

{{walk section-rename}}

## Kürzen

Ziehe die Griffe für Start und Ende, um den Abschnitt dort zu kappen, wo du ihn haben willst. Eine Kürzung muss mindestens {{fact sections.minTrimPoints}} Punkte der Linie behalten, sonst wird sie abgelehnt. Ein gekürzter Abschnitt ist ein anderes Stück Straße, deshalb werden seine Zeiten über die neue Linie gemessen.

{{walk section-trim}}

## Zusammenführen

Zwei Abschnitte, die eigentlich eine Straße sind, lassen sich verbinden. Hat ein Abschnitt einen ähnlichen in der Nähe, zeigt seine Seite einen Hinweis dazu. Tippe auf den Hinweis, und das Blatt **{{label sections.mergeSections}}** öffnet sich. Wähle den anderen Abschnitt. Veloq baut den behaltenen Abschnitt über die Aktivitäten von beiden neu auf.

{{gallery merge-confirm candidates}}

Bevor etwas geschrieben wird, listet die Vorschau die Aktivitäten, die eine Zusammenführung weglassen würde. Das sind Aktivitäten ohne Durchfahrt über die behaltene Linie. Die Aktivität bleibt in deiner Bibliothek. Sie wird nur auf diesem Abschnitt nicht mitgezählt.

## Ausschalten

Einen Abschnitt, den du nicht willst, kannst du ausschalten und später wieder einschalten. Öffne das Menü des Abschnitts und wähle **{{label sections.removeSection}}**.

{{walk section-switch-off}}

## Wenn eine Korrektur nicht hält

Abschnitte neu zu finden ist eine eigene Aktion, **{{label settings.reanalyzeSections}}**. Sie lässt die Abschnitte in Ruhe, die du gekürzt oder ausgeschaltet hast.

{{walk detection-rescan}}
