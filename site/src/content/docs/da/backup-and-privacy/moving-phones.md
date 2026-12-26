---
title: Flyt til en anden telefon
description: Få dit bibliotek tilbage på en ny telefon, fra en destination eller en fil.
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

Du skal bruge to ting på den nye telefon: dit login og gendannelsesnøglen. Hent nøglen ud, før du sletter den gamle.

## Den nemme måde

Log ind på den nye telefon, eller start uden en konto. Finder Veloq en backup, siger et kort i feedet det og viser, hvornår den blev skrevet. Intet bliver anvendt, før du siger ja. Siger du nej, kan du gendanne når som helst fra **{{label backup.title}}**.

Er backuppen forseglet, beder Veloq om gendannelsesnøglen. Skriv den med eller uden mellemrum.

## Gendan i hånden

Åbn **{{label backup.sectionRestore}}**.

{{walk backup-restore}}

- **{{label backup.importBackup}}** åbner en backupfil, du har gemt.
- **{{label backup.history}}** viser backups på hver destination, du har sat op. Sæt det samme sted op på den nye telefon først, og tryk så på **{{label backup.restoreFromDestination}}**.

Enhedskopien står ikke på den liste. På en iPhone kommer den af sig selv tilbage på en ny telefon fra iPhones egen backup. På Android flytter intet på telefonen med over på en ny, så tilføj i stedet en mappe, en server eller Google Drev. For at gendanne på en telefon, der allerede har et bibliotek, skal du tilføje en mappe eller en server og importere derfra.

Google Drev findes kun på Android, og dets backups ligger i en mappe, som kun Veloq kan åbne. De kan ikke gendannes på en iPhone. Hvis du måske skifter fra Android til en iPhone, så tilføj en mappe eller en server ud over Drev. Dine aktiviteter synkroniseres stadig igen fra intervals.icu eller Garmin.

## Hvad der kommer tilbage

Gendannelsen erstatter dine indstillinger og strækningsnavne med backuppens. Dine aktiviteter kommer tilbage fra det sted, de kom fra, intervals.icu eller Garmin, efterhånden som de synkroniseres igen, og dine strækningsnavne finder dem, når de er ankommet. Aktiviteter, som ingen forbundet kilde har, er kun med i backuppen, hvis du slog aktivitetsdata til under **{{label backup.sectionDestinations}}**.

Hver telefon har sit eget bibliotek. Navne, strækninger, labels og parrede løft, du ændrer på den ene telefon, når ikke den anden. Aktiviteter gør, via de tjenester, du forbinder.

## En backup fra et andet bibliotek på telefonen

Holder telefonen allerede en backup, der er skrevet under et andet bibliotek, holder Veloq op med at skrive sine egne backups, så den ikke overskriver den. Den tilbyder aldrig den backup på feedet i et bibliotek, der er i brug. Åbn **{{label backup.title}}**, og posten hedder **{{label backup.foreignRecordTitle}}**. **{{label backup.foreignRecordRestore}}** åbner posten og spørger, før den erstatter noget. **{{label backup.foreignRecordReplace}}** spørger endnu en gang og lader derefter den næste backup overskrive den.

## Én ting, den ikke tager med

En backup rummer aldrig din hjemmeplacering. Efter en gendannelse fortæller Veloq, at hjem blev udeladt, og tilbyder **{{label backup.setExportHome}}**. Indtil du sætter det igen, udelader eksporter start og slutning af hver aktivitet. [Hold hjemmet ude](../leaving-home-out/) fortæller hvorfor.
