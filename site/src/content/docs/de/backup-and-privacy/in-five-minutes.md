---
title: Backup und Datenschutz in fünf Minuten
description: Wo das Backup in der App liegt, welchen Wiederherstellungsschlüssel es zuerst verlangt und wohin ein Backup geht.
sidebar:
  order: 2
translatedFrom: 7d53679b204c099f96cdbd6fec85e62533eaaa12
claims:
  - says: A backup runs each day after sync when Automatic backup is on.
    proof: src/i18n/locales/en-GB.json#autoBackupScope
  - says: Backups wait until the recovery key is saved, and the screen leads with Save recovery key until it is. Exports do not wait.
    proof: src/features/settings/lib/backup/backupLeadAction.ts#backupLeadAction
  - says: Backup can go to this device, a folder, a WebDAV or Nextcloud server, and Google Drive; iPhones also offer iCloud Drive.
    proof: src/features/settings/components/backup/BackupDestinations.tsx
  - says: On an iPhone the device copy comes back on a new phone from the iPhone's own backup.
    proof: src/i18n/locales/en-GB.json#changesBackupCaption
  - says: On Android the device copy is off until you turn it on, and then it is kept in Documents/Veloq unless you pick another folder.
    proof: src/shared/native/backupFolder.ts#SHARED_BACKUP_FOLDER
  - says: Under Catching up, the screen says why the original files download, a few at a time in the background, and that nothing else waits for them.
    proof: src/features/settings/components/backup/CatchUpSection.tsx
---

Öffne **{{label backup.title}}** in den Einstellungen.

{{walk settings-backup}}

## Das Erste, was es verlangt

Eine frische Installation zeigt **{{label backup.pausedForKeyAction}}** und sagt dir, dass Backups warten, bis du das tust. Das ist keine Nörgelei. Jedes Backup wird mit einem Wiederherstellungsschlüssel versiegelt, und ein Backup, das du nicht öffnen kannst, ist kein Backup. Speichere den Schlüssel einmal, dann läuft das wartende Backup los. Ein Export, den du vorher machst, ist eine Datei deiner Wahl, und nur ihre verschlüsselte Form braucht den Schlüssel. [Der Wiederherstellungsschlüssel](../recovery-key/) erklärt, wie das geht.

## Dann schalte es ein

**{{label backup.autoBackup}}** sichert jeden Tag nach der Synchronisierung. Deine Abschnittsnamen, Bearbeitungen und Einstellungen sind immer dabei. Aktivitätsdateien, Streams und Wellnessdaten sind eigene Entscheidungen unter **{{label backup.sectionDestinations}}**.

{{walk backup-destinations}}

Ein Backup geht nur dorthin, wohin du es schickst: auf dieses Gerät, in einen Ordner, auf einen WebDAV- oder Nextcloud-Server oder zu Google Drive. Auf einem iPhone gibt es zusätzlich iCloud Drive, nur für Namen, Abschnitte und Einstellungen, denn Apple erlaubt keine Gesundheits- und Fitnessdaten in iCloud.

Die Gerätekopie solltest du dir merken. Auf einem iPhone liegt sie in der App, deshalb löscht das Deinstallieren von Veloq sie, und das iPhone-eigene Backup bringt sie auf ein neues iPhone. Auf Android ist sie aus, bis du sie einschaltest, und liegt dann standardmäßig in Documents/Veloq, wo sie eine Deinstallation übersteht, aber kein verlorenes Telefon, und nichts auf einem Android-Telefon zieht auf ein neues um. Ein Ordner, ein Server oder Drive überlebt den Verlust des Telefons, also füge eines davon hinzu. Drive gibt es nur auf Android, und seine Backups lassen sich nicht auf einem iPhone wiederherstellen. Wähle also einen Ordner oder einen Server, wenn du vielleicht die Plattform wechselst.

## Aufholen

Ab Version 0.5 bewahrt Veloq die Originaldatei jeder Aktivität auf deinem Telefon auf, damit du deine Bibliothek selbst sichern kannst. Solange Dateien ausstehen, sagt **{{label backup.catchUpTitle}}** das und nennt das Tempo. Sie treffen nach und nach im Hintergrund ein, und nichts anderes wartet darauf.

## Zwei Dinge, die du zuerst tun solltest

1. Speichere den Wiederherstellungsschlüssel.
2. Füge ein Ziel hinzu, das nicht das Telefon ist.

## Wenn etwas falsch aussieht

Ein Backup, das fehlschlägt, nennt auf diesem Bildschirm den Grund. [Wenn etwas schiefgeht](../when-something-goes-wrong/) erklärt jede Meldung.
