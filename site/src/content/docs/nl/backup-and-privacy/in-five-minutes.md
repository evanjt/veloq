---
title: Back-up en privacy in vijf minuten
description: Waar back-up in de app woont, de herstelsleutel waar hij eerst om vraagt en waar een back-up heen gaat.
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

Open **{{label backup.title}}** in Instellingen.

{{walk settings-backup}}

## Het eerste wat het vraagt

Een verse installatie toont **{{label backup.pausedForKeyAction}}** en zegt dat back-ups wachten tot je dat doet. Dat is geen zeur. Elke back-up wordt verzegeld met een herstelsleutel, en een back-up die je niet kunt openen is geen back-up. Bewaar de sleutel eenmaal en de wachtende back-up draait. Een export die je daarvoor maakt is een bestand dat jij kiest, en alleen de versleutelde vorm ervan heeft de sleutel nodig. [De herstelsleutel](../recovery-key/) zegt hoe.

## Zet hem dan aan

**{{label backup.autoBackup}}** maakt elke dag na de synchronisatie een back-up. Je sectienamen, bewerkingen en instellingen zitten er altijd in. Activiteitsbestanden, streams en welzijn zijn aparte keuzes onder **{{label backup.sectionDestinations}}**.

{{walk backup-destinations}}

Een back-up gaat alleen waarheen jij hem wijst: dit apparaat, een map, een WebDAV- of Nextcloud-server of Google Drive. Op een iPhone is iCloud Drive er ook, alleen voor namen, secties en instellingen, omdat Apple geen gezondheids- en fitnessgegevens in iCloud toestaat.

De kopie op het apparaat is die om te onthouden. Op een iPhone wordt hij in de app bewaard, dus Veloq verwijderen wist hem, en de eigen back-up van de iPhone brengt hem naar een nieuwe iPhone. Op Android staat hij uit tot je hem aanzet, en dan gaat hij standaard naar Documents/Veloq, wat een verwijdering overleeft maar geen verloren telefoon, en niets op een Android-telefoon verhuist naar een nieuwe. Een map, een server of Drive is wat het verlies van de telefoon overleeft, dus voeg er een toe. Drive bestaat alleen op Android en zijn back-ups kunnen niet op een iPhone worden hersteld, dus kies een map of een server als je van platform kunt wisselen.

## Bijwerken

Vanaf versie 0.5 bewaart Veloq het originele bestand van elke activiteit op je telefoon, zodat je bibliotheek van jou is en je er een back-up van kunt maken. Zolang er bestanden open staan, zegt **{{label backup.catchUpTitle}}** dat en geeft het tempo. Ze komen een paar tegelijk binnen op de achtergrond, en er wacht niets anders op.

## Twee dingen om als eerste te doen

1. Bewaar de herstelsleutel.
2. Voeg één bestemming toe die niet de telefoon is.

## Als het er verkeerd uitziet

Een back-up die mislukt zegt op dit scherm waarom. [Als er iets misgaat](../when-something-goes-wrong/) leest elk bericht.
