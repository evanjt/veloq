---
title: Auf ein anderes Telefon umziehen
description: Deine Bibliothek auf einem neuen Telefon zurückholen, aus einem Ziel oder aus einer Datei.
sidebar:
  order: 4
translatedFrom: c0571691edff3f46b3a7d968af8dfe51dcf08441
claims:
  - says: On a signed-in library with no activities, a found backup is offered once, and is never applied before it shows which one it is and when it was written.
    proof: src/features/settings/lib/backup/restorePrompt.ts#restorePromptDue
  - says: A sealed record from another library on the phone holds backups until you restore it or replace it, and is never offered on the feed.
    proof: src/features/settings/lib/backup/foreignRecord.ts
  - says: Restoring replaces settings and section names with the backup's.
    proof: src/i18n/locales/en-GB.json#restoreInfo
  - says: A backup can be opened from a file with Import backup.
    proof: src/features/settings/components/backup/BackupRestore.tsx
  - says: The device copy is not listed in Find backups.
    proof: src/i18n/locales/en-GB.json#noBrowsableDestination
  - says: On a new iPhone the device copy comes back from the iPhone's own backup.
    proof: src/i18n/locales/en-GB.json#changesBackupCaption
  - says: On Android nothing on the phone moves to a new one, since Android's own backup is off for Veloq.
    proof: src/plugins/with-android-backup.js#configureManifest
  - says: Each phone keeps its own library, so names and sections changed on one phone do not reach another.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/sections/naming.rs#set_section_name
  - says: Activities arrive on each phone by sync from the services you connect.
    proof: modules/veloqrs/rust/veloqrs/src/net/sync/manager.rs#sync_activities_window
  - says: Google Drive backups restore on Android only, so a folder or server is the way back on an iPhone.
    proof: src/i18n/locales/en-GB.json#carrierGoogleDriveDescription
---

Du brauchst zwei Dinge auf dem neuen Telefon: deine Anmeldung und den Wiederherstellungsschlüssel. Hol dir den Schlüssel vom alten Telefon, bevor du es löschst.

## Der einfache Weg

Melde dich auf dem neuen Telefon an oder starte ohne Konto. Wenn Veloq ein Backup findet, sagt dir das eine Karte im Feed und zeigt, wann es geschrieben wurde. Nichts wird angewendet, bevor du Ja sagst. Sagst du Nein, kannst du jederzeit unter **{{label backup.title}}** wiederherstellen.

Ist das Backup versiegelt, fragt Veloq nach dem Wiederherstellungsschlüssel. Tippe ihn mit oder ohne Leerzeichen ein.

## Von Hand wiederherstellen

Öffne **{{label backup.sectionRestore}}**.

{{walk backup-restore}}

- **{{label backup.importBackup}}** öffnet eine Backup-Datei, die du gespeichert hast.
- **{{label backup.history}}** listet die Backups an jedem Ziel auf, das du eingerichtet hast. Richte auf dem neuen Telefon zuerst denselben Ort ein und tippe dann auf **{{label backup.restoreFromDestination}}**.

Die Gerätekopie steht nicht in dieser Liste. Auf einem iPhone kommt sie auf einem neuen Telefon von selbst zurück, aus dem iPhone-eigenen Backup. Auf Android zieht nichts vom Telefon auf ein neues um, also füge stattdessen einen Ordner, einen Server oder Google Drive hinzu. Um auf einem Telefon wiederherzustellen, das schon eine Bibliothek enthält, füge einen Ordner oder einen Server hinzu und importiere von dort.

Google Drive gibt es nur auf Android, und seine Backups liegen in einem Ordner, den nur Veloq öffnen kann. Sie lassen sich nicht auf einem iPhone wiederherstellen. Wenn du vielleicht von Android auf ein iPhone wechselst, füge zusätzlich zu Drive einen Ordner oder einen Server hinzu. Deine Aktivitäten werden trotzdem wieder von intervals.icu oder Garmin synchronisiert.

## Was zurückkommt

Das Wiederherstellen ersetzt deine Einstellungen und Abschnittsnamen durch die des Backups. Deine Aktivitäten kommen von dort zurück, woher sie stammen, von intervals.icu oder Garmin, sobald sie wieder synchronisiert werden, und deine Abschnittsnamen finden sie, sobald sie angekommen sind. Aktivitäten, die keine verbundene Quelle hält, stecken nur im Backup, wenn du unter **{{label backup.sectionDestinations}}** die Aktivitätsdaten eingeschaltet hast.

Jedes Telefon führt seine eigene Bibliothek. Namen, Abschnitte, Labels und gekoppelte Lifts, die du auf einem Telefon änderst, erreichen das andere nicht. Aktivitäten schon, über die Dienste, die du verbindest.

## Ein Backup einer anderen Bibliothek auf dem Telefon

Hält das Telefon schon ein Backup einer anderen Bibliothek, hält Veloq die eigenen Backups an, damit es nichts überschreibt. Auf dem Feed einer genutzten Bibliothek wird es nie angeboten. Öffne **{{label backup.title}}**: Der Eintrag heißt **{{label backup.foreignRecordTitle}}**. **{{label backup.foreignRecordRestore}}** öffnet ihn und fragt, bevor etwas ersetzt wird. **{{label backup.foreignRecordReplace}}** fragt noch einmal und lässt dann das nächste Backup darüberschreiben.

## Eine Sache, die es nicht mitnimmt

Ein Backup enthält den Standort deines Zuhauses nie. Nach einer Wiederherstellung sagt Veloq dir, dass das Zuhause ausgelassen wurde, und bietet **{{label backup.setExportHome}}** an. Solange du es nicht erneut festlegst, lassen Exporte Start und Ende jeder Aktivität weg. [Zuhause auslassen](../leaving-home-out/) erklärt, warum.
