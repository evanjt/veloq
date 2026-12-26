---
title: Back-up e privacy in cinque minuti
description: Dove sta il back-up nell'app, la chiave di recupero che chiede per prima e dove va a finire un back-up.
sidebar:
  order: 2
translatedFrom: 4a1396b6c2133aa7fdb14281b4e6eb68d7c7f0b7
claims:
  - says: A backup runs each day after sync when Automatic backup is on.
    proof: src/i18n/locales/en-GB.json#autoBackupScope
  - says: Backups wait until the recovery key is saved, and the screen leads with Save recovery key until it is. Exports do not wait.
    proof: src/features/settings/lib/backup/backupLeadAction.ts#backupLeadAction
  - says: Backup can go to this device, a folder, a WebDAV or Nextcloud server, and Google Drive; iPhones also offer iCloud Drive.
    proof: src/features/settings/components/backup/BackupDestinations.tsx
  - says: On an iPhone the device copy comes back on a new phone from the iPhone's own backup.
    proof: src/i18n/locales/en-GB.json#changesBackupCaption
  - says: On Android the device copy is kept in Documents/Veloq unless you pick another folder.
    proof: src/shared/native/backupFolder.ts#SHARED_BACKUP_FOLDER
---

Apri **{{label backup.title}}** nelle Impostazioni.

{{walk settings-backup}}

## La prima cosa che chiede

Su un'installazione nuova vedi **{{label backup.pausedForKeyAction}}** e l'app ti dice che i back-up aspettano finché non lo fai. Non è una seccatura. Ogni back-up è sigillato con una chiave di recupero, e un back-up che non riesci ad aprire non è un back-up. Salva la chiave una volta e il back-up in attesa parte. Un'esportazione fatta prima è un file che scegli tu, e solo la sua versione cifrata ha bisogno della chiave. [La chiave di recupero](../recovery-key/) spiega come.

## Poi, accendilo

**{{label backup.autoBackup}}** fa il back-up ogni giorno dopo la sincronizzazione. I nomi delle sezioni, le modifiche e le impostazioni ci sono sempre. I file delle attività, i flussi e il benessere sono scelte separate in **{{label backup.sectionDestinations}}**.

{{walk backup-destinations}}

Un back-up va solo dove lo indirizzi tu: questo dispositivo, una cartella, un server WebDAV o Nextcloud, oppure Google Drive. Su iPhone c'è anche iCloud Drive, solo per nomi, sezioni e impostazioni, perché Apple non permette dati di salute e fitness in iCloud.

La copia sul dispositivo è quella da ricordare. Su iPhone sta dentro l'app, quindi disinstallare Veloq la cancella, e il back-up dell'iPhone stesso la porta su un nuovo iPhone. Su Android il posto predefinito è Documents/Veloq, che sopravvive a una disinstallazione ma non a un telefono perso, e niente su un telefono Android passa a uno nuovo. Una cartella, un server o Drive è ciò che sopravvive alla perdita del telefono, quindi aggiungine uno. Drive c'è solo su Android e i suoi back-up non si ripristinano su iPhone, quindi scegli una cartella o un server se potresti cambiare piattaforma.

## Due cose da fare subito

1. Salva la chiave di recupero.
2. Aggiungi una destinazione che non sia il telefono.

## Quando qualcosa non torna

Un back-up che fallisce dice perché su questa schermata. [Quando qualcosa va storto](../when-something-goes-wrong/) spiega ogni messaggio.
