---
title: Zuhause auslassen
description: So hältst du Start und Ende deiner Aktivitäten, also dort, wo du wohnst, aus einer geteilten Strecke heraus.
sidebar:
  order: 6
translatedFrom: 87ebba184ddbac39fc38a5dde9823dffbc2790e3
claims:
  - says: With a home set and a radius, GPX and FIT files leave out every part of each track inside a displaced circle that holds the radius around home, and only the exported copy is shortened.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/export.rs#PrivacyTrim
  - says: A library export of GPX or FIT files is trimmed the same way as a single share.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/tests/library_export.rs#a_fit_export_is_trimmed_by_the_privacy_radius_as_a_single_share_is
  - says: The decrypted and encrypted library exports are complete copies that keep the home location.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/tests/library_export.rs#a_decrypted_export_keeps_every_record_and_the_original_whole_under_a_privacy_radius
  - says: No backup carries the home coordinates; a backup carries a marker that a home was chosen, and the restore asks for it again.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/record_backup.rs#home_as_marker
  - says: A home that was chosen and is not held trims around where each track starts and stops.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/export.rs#PrivacyTrim
  - says: With no radius chosen yet, each activity file leaves out its start and end.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/export/privacy.rs#UNANSWERED_RADIUS_M
---

Eine Aktivität, die an deiner Haustür beginnt, zeigt deine Haustür. Wenn du die Strecke teilst oder die Datei postest, sieht jeder, wo du wohnst.

## Einrichten

Öffne unter **{{label backup.sectionExport}}** den Eintrag **{{label settings.exportPrivacyRowTitle}}**.

{{walk backup-export}}

Veloq schaut, wo die meisten deiner Aktivitäten starten. Wenn ein Ort heraussticht, schlägt es ihn vor, und **{{label settings.exportPrivacyConfirm}}** übernimmt ihn als Zuhause. Oder tippe auf die Karte, um das Zuhause dorthin zu setzen, wo es hingehört. Wähle dann einen Radius. Veloq sagt dir, wie viele deiner Aktivitäten das kürzt, bevor du dich darauf verlässt.

{{walk backup-export-home}}

Ist **{{label settings.exportPrivacyTitle}}** eingeschaltet, lassen GPX- und FIT-Dateien jeden Teil einer Strecke weg, der innerhalb eines Kreises um das Zuhause liegt, egal wo in der Aktivität er vorkommt. Dieser Kreis ist nicht auf deiner Haustür zentriert: Er ist um ein Drittel bis die Hälfte des Radius von ihr weg verschoben und um denselben Betrag größer gemacht, sodass der gewählte Radius immer in ihm liegt und Dateien, die du über längere Zeit teilst, nicht festlegen, wo dein Zuhause ist. Die Verschiebung wird von einem Geheimnis bestimmt, das auf dem Gerät bleibt und sich ändert, wenn du das Zuhause verschiebst. Die Karte zeigt diesen Kreis, und die Zahl der gekürzten Aktivitäten wird gegen ihn gezählt, auch für Aktivitäten, die unterwegs am Zuhause vorbeiführen. Nur die exportierte Kopie wird gekürzt. In deiner Bibliothek ändert sich nichts, und deine Abschnitte und Zeiten werden auf den vollständigen Strecken gemessen.

## Start und Ende ohne Zuhause weglassen

Wenn du zum ersten Mal eine Aktivität teilst, fragt Veloq, ob Start und Ende weggelassen werden sollen. Wählst du das, lässt jede Datei die ersten und letzten 250 m der Strecke weg, und es wird kein Zuhause gesetzt. **{{label settings.exportPrivacyRowTitle}}** sagt dann, dass Start und Ende weggelassen werden, und **{{label settings.exportPrivacyTitle}}** ist an. Schalte es aus, um ganze Dateien zu teilen, ganz ohne Zuhause. Setzt du später ein Zuhause, wird stattdessen darum herum gekürzt. Hast du noch nicht gewählt, lässt jede Aktivitätsdatei ihren Start und ihr Ende weg, bis du es tust, und das Sheet sagt es dir. <!-- figure: the 250 m radius, UNANSWERED_RADIUS_M in persistence/export.rs -->

## Was es abdeckt

- GPX- und FIT-Dateien, ob du eine Aktivität teilst oder viele exportierst.
- Dieselben Dateien, wenn du sie auf der Connect-Seite erzeugst. Auf deren Exportseite steht, ob ein Kürzen eingestellt ist.

## Was es nicht abdeckt

- Der verschlüsselte und der entschlüsselte Export sind vollständige Kopien. Sie behalten den Standort deines Zuhauses und deine vollständigen Strecken, denn sie sind dafür da, deine Bibliothek umzuziehen oder aufzubewahren, nicht zum Teilen.
- Ein Backup. Es enthält die Koordinaten deines Zuhauses nie. Es enthält nur einen Vermerk, dass du eines gewählt hast, und nach einer Wiederherstellung bittet Veloq dich, es erneut festzulegen.

## Wenn eine Aktivität zu kurz zum Teilen ist

Bleibt nach dem Kürzen zu wenig von einer Strecke übrig, sagt Veloq, dass nichts zum Exportieren übrig ist, statt eine Datei zu schreiben.
