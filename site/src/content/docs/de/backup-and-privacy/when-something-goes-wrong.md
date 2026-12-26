---
title: Wenn etwas schiefgeht
description: Was die Meldungen zu Backup und Wiederherstellung bedeuten und was du jeweils tun kannst.
sidebar:
  order: 8
translatedFrom: 7b6635bd70463dba5a1b765c50c1e8dc372394dc
claims:
  - says: A failed backup says why on the Backup & restore screen, with the time of the last failed attempt.
    proof: src/features/settings/lib/backup/backupFailure.ts
  - says: A server that did not respond or could not be reached is tried again later.
    proof: src/i18n/locales/en-GB.json#backupFailedServer
  - says: A wrong key does not open a backup, and nothing is changed.
    proof: src/i18n/locales/en-GB.json#recoveryKeyWrong
  - says: A destination that has not answered for three days is named on the Backup & restore screen with the day it last answered.
    proof: src/features/settings/components/BackupStatusLine.tsx
---

Öffne **{{label backup.title}}**. Ein Fehler erscheint bei dem Ziel, das fehlgeschlagen ist, mit dem Tag des letzten Versuchs.

{{walk settings-backup}}

## Backups sind angehalten

**{{label backup.pausedForKey}}.** Öffne [den Wiederherstellungsschlüssel](../recovery-key/) und speichere ihn.

## Ein Ziel wird abgelehnt

- **Der Server hat deinen Benutzernamen oder dein Passwort abgelehnt.** Bearbeite das Ziel und teste die Verbindung erneut.
- **Der Server konnte den Backup-Ordner nicht finden.** Die Serveradresse ist falsch. Prüfe sie.
- **Auf dem Server ist kein Platz mehr.** Gib etwas frei oder wähle ein anderes Ziel.
- **Google Drive verlangt eine erneute Anmeldung.** Tippe neben Google Drive auf **{{label backup.carrierGoogleDriveSignIn}}**.
- **Veloq kann den Backup-Ordner nicht mehr erreichen.** Wähle den Ordner erneut aus.
- **Veloq konnte das Backup nicht auf diesem Telefon schreiben.** Das Telefon ist voll. Gib Speicher frei und sichere dann erneut.

## Es wird erneut versucht

**Der Server hat nicht geantwortet** und **Veloq konnte den Server nicht erreichen** sind nicht deine Schuld und erfordern nichts von dir. Veloq versucht es später erneut. Dasselbe gilt für ein Backup, das es geschrieben, aber zur Prüfung nicht zurücklesen konnte.

Ein kurzer Ausfall wird nicht angezeigt. Hat ein Ziel seit drei Tagen oder länger nicht geantwortet, nennt der Bildschirm „Backup & Wiederherstellung“ es in einer eigenen Zeile mit dem Tag, an dem es zuletzt geantwortet hat, und der Fehler erscheint bei diesem Ziel. Die oberste Zeile nennt nur die Orte, die die neueste Kopie halten. Sobald das Ziel wieder antwortet, verschwinden seine Zeile und der Fehler. Die Backup-Zeile auf dem Bildschirm für Hintergrundaufgaben gibt dieselbe Antwort: Sie wartet, solange eine Kopie aussteht, und braucht dich nur bei einem Fehler, den dieser Bildschirm nennt.

## Eine Wiederherstellung hat nicht geklappt

- **Dieser Schlüssel öffnet die Sicherung nicht.** Der eingegebene Schlüssel ist nicht der, der sie versiegelt hat. Hast du den Schlüssel geändert, stammt das Backup vielleicht von davor. Probiere den alten.
- **Diese Sicherung gehört zu einem anderen Konto.** Melde dich mit diesem Konto an, um sie wiederherzustellen.
- **Die Sicherungsdatei ist leer oder fehlt.** Die Datei ist nicht vollständig angekommen. Hol sie dir noch einmal.

Von einer abgebrochenen Wiederherstellung wird nichts übernommen. Sie wird beim nächsten Start von selbst fortgesetzt, oder du kannst sie mit **{{label backup.discardImport}}** verwerfen, und deine Bibliothek bleibt, wie sie ist.
