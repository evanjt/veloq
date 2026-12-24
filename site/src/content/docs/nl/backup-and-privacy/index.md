---
title: Back-up en privacy
description: Je bibliotheek veilig houden, naar een andere telefoon verhuizen, eruit halen en verwijderen.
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

Je bibliotheek staat op je telefoon, dus je telefoon is de enige kopie tenzij je er nog een maakt. Dit onderwerp gaat over hoe je er een maakt, hoe je hem terugkrijgt, hoe je hem eruit haalt en hoe je hem verwijdert.

Niets hier vraagt om een account bij ons. Wij bewaren je training niet. Waar een back-up heen gaat is een plek die jij kiest.

## Hier beginnen

- [In vijf minuten](in-five-minutes/): het scherm Back-up en herstel, en het ene dat het je eerst vraagt.
- [De herstelsleutel](recovery-key/): wat het is, waar je hem bewaart en wat er zonder gebeurt.
- [Naar een andere telefoon verhuizen](moving-phones/): je bibliotheek terugkrijgen.
- [Als je telefoon kwijt is](if-your-phone-is-lost/): wat je uitzet, en in welke volgorde, als de telefoon weg is.
- [Je gegevens exporteren](exporting/): een bestand dat je kunt bewaren, op een computer openen of aan iemand geven.
- [Thuis weglaten](leaving-home-out/): waar je woont buiten een gedeelde track houden.
- [Je gegevens verwijderen](deleting/): uitloggen en de bibliotheek wissen.
- [Het certificaat van een thuisserver](home-server-certificate/): het certificaat van een WebDAV- of Nextcloud-server thuis vertrouwen.
- [Als er iets misgaat](when-something-goes-wrong/): de berichten die een back-up kan geven en wat elk betekent.
