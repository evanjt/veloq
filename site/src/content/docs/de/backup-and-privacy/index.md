---
title: Backup und Datenschutz
description: Deine Bibliothek sichern, auf ein anderes Telefon mitnehmen, herausnehmen und löschen.
sidebar:
  order: 1
translatedFrom: 9ad05c09df70194a918a457bf33e5f1ba6648bbf
claims:
  - says: Backups, exports and a restore are made on the phone, and a backup is written only to a destination you set up.
    proof: src/features/settings/components/backup/BackupDestinations.tsx
  - says: Nothing leaves the phone as a backup until the recovery key is saved.
    proof: src/features/settings/lib/backup/backupLeadAction.ts#backupLeadAction
  - says: Until the recovery key is saved, an export offers the decrypted file only.
    proof: src/features/settings/components/ExportFormSheet.tsx#ExportFormSheet
---

Deine Bibliothek liegt auf deinem Telefon, also ist dein Telefon die einzige Kopie, solange du keine weitere machst. In diesem Thema geht es darum, wie du eine machst, wie du sie zurückholst, wie du sie herausnimmst und wie du sie löschst.

Nichts davon braucht ein Konto bei uns. Wir speichern dein Training nicht. Wohin ein Backup geht, ist ein Ort, den du selbst wählst.

## Hier anfangen

- [In fünf Minuten](in-five-minutes/): der Bildschirm Backup & Wiederherstellung und das Eine, worum er dich zuerst bittet.
- [Der Wiederherstellungsschlüssel](recovery-key/): was er ist, wo du ihn aufbewahrst und was ohne ihn passiert.
- [Auf ein anderes Telefon umziehen](moving-phones/): deine Bibliothek zurückholen.
- [Wenn dein Telefon verloren geht](if-your-phone-is-lost/): was du abschalten solltest und in welcher Reihenfolge, wenn das Telefon weg ist.
- [Deine Daten exportieren](exporting/): eine Datei, die du behalten, auf einem Computer öffnen oder weitergeben kannst.
- [Zuhause auslassen](leaving-home-out/): deinen Wohnort aus einer geteilten Strecke heraushalten.
- [Deine Daten löschen](deleting/): abmelden und die Bibliothek leeren.
- [Das Zertifikat eines Heimservers](home-server-certificate/): dem Zertifikat eines WebDAV- oder Nextcloud-Servers bei dir zu Hause vertrauen.
- [Wenn etwas schiefgeht](when-something-goes-wrong/): die Meldungen, die ein Backup geben kann, und was jede bedeutet.
