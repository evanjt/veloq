---
title: Backup og privatliv
description: Hold dit bibliotek i sikkerhed, flyt det til en anden telefon, tag det ud og slet det.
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

Dit bibliotek ligger på din telefon, så din telefon er den eneste kopi, medmindre du laver en anden. Dette emne handler om, hvordan du laver en, får den tilbage, tager dit bibliotek ud og sletter det.

Intet her kræver en konto hos os. Vi har ikke din træning. Hvor en backup havner, er et sted, du selv vælger.

## Start her

- [På fem minutter](in-five-minutes/): skærmen Backup & gendannelse og den ene ting, den beder dig om først.
- [Gendannelsesnøglen](recovery-key/): hvad den er, hvor du skal gemme den, og hvad der sker uden den.
- [Flyt til en anden telefon](moving-phones/): få dit bibliotek tilbage.
- [Hvis din telefon er væk](if-your-phone-is-lost/): hvad du skal lukke ned, og i hvilken rækkefølge, når telefonen er væk.
- [Eksport af dine data](exporting/): en fil, du kan gemme, åbne på en computer eller give videre.
- [Hold hjemmet ude](leaving-home-out/): hold det sted, du bor, ude af et delt spor.
- [Sletning af dine data](deleting/): log ud og ryd biblioteket.
- [En hjemmeservers certifikat](home-server-certificate/): stol på certifikatet fra en WebDAV- eller Nextcloud-server derhjemme.
- [Når noget går galt](when-something-goes-wrong/): de beskeder, en backup kan give, og hvad hver betyder.
