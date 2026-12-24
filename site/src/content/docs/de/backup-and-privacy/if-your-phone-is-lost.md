---
title: Wenn dein Telefon verloren geht
description: Was du in welcher Reihenfolge abschalten solltest, wenn ein Telefon mit deiner Bibliothek verloren geht oder gestohlen wird.
sidebar:
  order: 9
translatedFrom: 2c85a7474d4ba052aa2a597688cc562942ffee26
claims:
  - says: Nobody can reach into a lost phone from outside, Veloq included.
    proof: site/static/privacy/index.html
  - says: Find My and Find My Device are the platform's own services. Erasing the phone removes Veloq and the library on it.
    proof: site/static/privacy/index.html
  - says: Removing Veloq in intervals.icu settings stops the phone reading your account, and does not delete your activities there.
    proof: site/static/privacy/index.html
  - says: The WebDAV login for automatic backup is kept on the phone, so a new password stops it writing there.
    proof: src/features/settings/lib/autobackup/backends/webdavBackend.ts
  - says: Removing Veloq at Google gives back the Drive access automatic backup uses. Backups already written stay in Drive.
    proof: src/features/settings/lib/autobackup/backends/googleDriveBackend.ts#forgetGoogleDrive
  - says: A Garmin Personal key signs the phone in to Garmin, and is deleted at Garmin.
    proof: src/features/auth/lib/garminSignIn.ts
  - says: A computer linked to the phone stays linked until it is unlinked on that computer.
    proof: web/connect/UnlinkDialog.tsx
  - says: A restore brings back the library from a destination you set up, or from a backup file.
    proof: src/features/settings/components/backup/BackupRestore.tsx
  - says: Changing the recovery key keeps the old key in use until the new one is saved.
    proof: src/features/settings/lib/backup/backupKey.ts#changeRecoveryKey
  - says: A file exported or copied before the change still opens with the old key.
    proof: src/i18n/locales/en-GB.json#recoveryKeyChangeMessage
  - says: A lost recovery key leaves nobody able to open the backups it sealed, Veloq included.
    proof: src/i18n/locales/en-GB.json#recoveryKeyLostFinal
  - says: On a first launch, Start without it begins an empty library, and activities come back from the sources you connect.
    proof: src/i18n/locales/en-GB.json#recoveryKeyStartWithoutNote
---

Geh die Schritte der Reihe nach durch. Jeder Schritt sperrt eine Stelle, die das verlorene Telefon noch erreichen kann. Das Telefon selbst kommt zuerst, weil nur die Plattform es erreichen kann.

## Der Reihe nach

1. **Sperre oder lösche das Telefon.** Nutze „Wo ist?“ auf einem iPhone oder „Mein Gerät finden“ auf Android. Wenn du das Telefon löschst, werden Veloq und die Bibliothek darauf entfernt.
2. **Entferne Veloq in den Einstellungen von intervals.icu.** Das Telefon kann dein Konto lesen, bis du das tust. Deine Aktivitäten bleiben unberührt in intervals.icu.
3. **Ändere das Passwort deines WebDAV-Servers.** Überspring das, wenn du nicht auf einen WebDAV-Server gesichert hast. Das automatische Backup behält die Anmeldedaten auf dem Telefon.
4. **Entferne Veloq aus deinem Google-Konto.** Überspring das, wenn du nicht auf Google Drive gesichert hast. Bereits geschriebene Backups bleiben in deinem Drive, bis du sie löschst.
5. **Lösche den Garmin-Schlüssel bei Garmin.** Überspring das, wenn du dich nicht mit einem Schlüssel bei Garmin angemeldet hast. Der Schlüssel liegt auf dem Telefon.
6. **Hebe die Verknüpfung des alten Telefons auf jedem Computer auf.** Öffne die Geräteliste in [Connect](../../connect/linking-a-computer/) auf jedem Computer, der verknüpft war, und hebe dort die Verknüpfung des Telefons auf.
7. **Stelle auf dem neuen Telefon wieder her.** Melde dich an und folge dann [Auf ein anderes Telefon umziehen](../moving-phones/). Stelle erst wieder her, wenn das verlorene Telefon nicht mehr in dein Backup schreiben kann.
8. **Ersetze den Wiederherstellungsschlüssel, wenn er auf dem verlorenen Telefon lag.** Erstelle nach der Wiederherstellung einen neuen Schlüssel. Backups nutzen weiter den alten Schlüssel, bis der neue gespeichert ist. Eine Datei, die du exportiert oder anderswohin kopiert hast, lässt sich weiter mit dem alten Schlüssel öffnen.

## Was sich nicht rückgängig machen lässt

Niemand kann von außen in ein verlorenes Telefon eingreifen. Veloq kann es von hier aus nicht löschen, nicht sperren und nicht aufhalten. Die obigen Schritte sperren, was das Telefon erreichen kann. Sie entfernen nicht, was das Telefon bereits enthält.

Lag der Wiederherstellungsschlüssel nur auf dem verlorenen Telefon, kann niemand die Backups öffnen, die er versiegelt hat. Veloq eingeschlossen.

## Ohne den Schlüssel starten

Auf einem neuen Telefon fragt Veloq nach dem Wiederherstellungsschlüssel, wenn es ein versiegeltes Backup findet. Hast du den Schlüssel nicht, wähle **Ich habe diesen Schlüssel nicht**, dann **Ohne sie starten**. Veloq beginnt mit einer leeren Bibliothek, und nichts wird gelöscht. Aktivitäten kommen von intervals.icu und den anderen Quellen zurück, die du verbindest. Bearbeitungen, Abschnittsnamen und Einstellungen, die nur dieses Backup enthielt, kommen nicht zurück. Das Backup bleibt, wo es ist, sodass ein später gefundener Schlüssel es in den Einstellungen noch öffnen kann.
