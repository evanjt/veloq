---
title: Eksportér dine data
description: Tag dit bibliotek ud som én fil, krypteret eller åben, og hvad hver rummer.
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

En eksport er hele dit bibliotek i én .zip, lavet nu, af dig, til at gemme eller flytte.

Åbn **{{label backup.sectionExport}}** under **{{label backup.title}}**.

{{walk backup-export}}

Tryk på **{{label backup.exportBackup}}** og vælg en form. Arket åbner, uanset om du har gemt din gendannelsesnøgle. Indtil du har det, tilbydes kun den dekrypterede form, og telefonens lås bliver spurgt, før den skrives. Den krypterede form dukker op, når du gemmer nøglen.

## Krypteret

**{{label backup.exportEncrypted}}** er den anbefalede form. Den åbner i Veloq på en anden telefon eller på en computer med din gendannelsesnøgle. Den, der finder filen, kan ikke læse den.

## Dekrypteret

**{{label backup.exportDecrypted}}** er åben og ubeskyttet. Aktiviteter er almindelige FIT-filer, og journalen er læsbar JSON. Veloq advarer dig, fordi filen rummer din hjemmeplacering og ubeskårne spor, og enhver med den kan læse din træning. Vælg den, når et andet program skal læse filen, og hold den privat.

Siden **{{label backup.exportOpenGuide}}** ligger på sitet: [åbn en eksport på din computer](/open-export/).

## Hvilken er en backup

En eksport er ikke en tidsplan. Det er en kopi, du lavede på én dag. Til en kopi, der holder sig opdateret selv, brug [automatisk backup](../in-five-minutes/).

## Én ting at vide om hjemmet

En eksport er en komplet kopi. Den forkorter ikke sporene. [Lad hjemmet ude](../leaving-home-out/) siger, hvilke eksporter der gør.
