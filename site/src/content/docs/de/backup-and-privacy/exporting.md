---
title: Deine Daten exportieren
description: Deine Bibliothek als eine Datei herausnehmen, verschlüsselt oder offen, und was jede enthält.
sidebar:
  order: 5
translatedFrom: 0642d804b6543b8aa953c75b430147963448a07c
claims:
  - says: Export saves everything as a .zip, either encrypted or decrypted.
    proof: src/features/settings/components/ExportFormSheet.tsx
  - says: An encrypted export opens in Veloq on another phone, or on a computer with the recovery key.
    proof: src/i18n/locales/en-GB.json#exportEncryptedDetail
  - says: A decrypted export holds activities as open FIT files and the record as readable JSON, untrimmed, with the home location.
    proof: src/i18n/locales/en-GB.json#decryptedWarning
  - says: The export sheet opens whether or not the recovery key is saved. Until the key is saved it offers the decrypted export only, and the encrypted one appears once it is.
    proof: src/features/settings/components/ExportFormSheet.tsx#ExportFormSheet
  - says: A decrypted export asks the phone's lock before it is written.
    proof: src/features/settings/lib/backup/backup.ts#exportRecordBackup
---

Ein Export ist deine ganze Bibliothek in einer .zip-Datei, jetzt von dir erstellt, zum Aufbewahren oder Umziehen.

Öffne **{{label backup.sectionExport}}** unter **{{label backup.title}}**.

{{walk backup-export}}

Tippe auf **{{label backup.exportBackup}}** und wähle eine Form. Das Sheet öffnet sich, egal ob du deinen Wiederherstellungsschlüssel gespeichert hast. Solange du das nicht getan hast, wird nur die entschlüsselte Form angeboten, und die Sperre deines Telefons wird abgefragt, bevor sie geschrieben wird. Die verschlüsselte Form erscheint, sobald du den Schlüssel speicherst.

## Verschlüsselt

**{{label backup.exportEncrypted}}** ist die empfohlene Form. Sie lässt sich in Veloq auf einem anderen Telefon öffnen, oder auf einem Computer mit deinem Wiederherstellungsschlüssel. Wer die Datei findet, kann sie nicht lesen.

## Entschlüsselt

**{{label backup.exportDecrypted}}** ist offen und ungeschützt. Aktivitäten sind einfache FIT-Dateien, und der Datensatz ist lesbares JSON. Veloq warnt dich, weil die Datei deinen Wohnort und ungekürzte Strecken enthält und jeder, der sie hat, dein Training lesen kann. Wähle sie, wenn ein anderes Programm die Datei lesen muss, und halte sie privat.

Die Seite **{{label backup.exportOpenGuide}}** gibt es auf der Website: [einen Export auf deinem Computer öffnen](/open-export/).

## Welche davon ein Backup ist

Ein Export ist kein Zeitplan. Er ist eine Kopie, die du an einem Tag gemacht hast. Für eine Kopie, die sich selbst aktuell hält, nimm das [automatische Backup](../in-five-minutes/).

## Eine Sache zum Wohnort

Ein Export ist eine vollständige Kopie. Er kürzt die Strecken nicht. [Den Wohnort auslassen](../leaving-home-out/) sagt, welche Exporte das tun.
