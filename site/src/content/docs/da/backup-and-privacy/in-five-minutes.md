---
title: Backup og privatliv på fem minutter
description: Hvor backup findes i appen, gendannelsesnøglen den spørger om først, og hvor en backup havner.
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

Åbn **{{label backup.title}}** i Indstillinger.

{{walk settings-backup}}

## Det første, den spørger om

En ny installation viser **{{label backup.pausedForKeyAction}}** og fortæller, at backups venter, til du gør det. Det er ikke utidigt pjat. Hver backup er forseglet med en gendannelsesnøgle, og en backup, du ikke kan åbne, er ingen backup. Gem nøglen én gang, så kører den ventende backup. En eksport, du laver inden da, er en fil, du selv vælger, og kun den krypterede udgave behøver nøglen. [Gendannelsesnøglen](../recovery-key/) viser hvordan.

## Så, slå den til

**{{label backup.autoBackup}}** tager backup hver dag efter synkronisering. Dine strækningsnavne, redigeringer og indstillinger er altid med. Aktivitetsfiler, streams og wellness er separate valg under **{{label backup.sectionDestinations}}**.

{{walk backup-destinations}}

En backup går kun derhen, du peger på: denne enhed, en mappe, en WebDAV- eller Nextcloud-server eller Google Drev. På en iPhone er iCloud Drive også med, men kun til navne, strækninger og indstillinger, da Apple ikke tillader sundheds- og fitnessdata i iCloud.

Enhedskopien er den, du skal huske. På en iPhone ligger den inde i appen, så afinstallerer du Veloq, slettes den, og det er iPhones egen backup, der bærer den over på en ny iPhone. På Android er den slået fra, til du slår den til, og så ligger den som standard i Documents/Veloq, hvilket overlever en afinstallation men ikke en mistet telefon, og intet på en Android-telefon flytter med over på en ny. En mappe, en server eller Drev er det, der overlever, at du mister telefonen, så tilføj en af dem. Drev findes kun på Android, og dets backups kan ikke gendannes på en iPhone, så vælg en mappe eller en server, hvis du måske skifter platform.

## Indhentning

Fra version 0.5 gemmer Veloq originalfilen til hver aktivitet på din telefon, så dit bibliotek er dit at tage backup af. Mens der stadig mangler filer, siger **{{label backup.catchUpTitle}}** det og angiver tempoet. De kommer et par stykker ad gangen i baggrunden, og intet andet venter på dem.

## To ting, der er værd at gøre først

1. Gem gendannelsesnøglen.
2. Tilføj en destination, der ikke er telefonen.

## Når det ser forkert ud

En backup, der mislykkes, siger hvorfor på denne skærm. [Når noget går galt](../when-something-goes-wrong/) gennemgår hver besked.
