---
title: Sauvegarde et confidentialité en cinq minutes
description: Où se trouve la sauvegarde dans l'app, la clé de récupération qu'elle demande d'abord, et où va une sauvegarde.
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

Ouvre **{{label backup.title}}** dans les Réglages.

{{walk settings-backup}}

## La première chose qu'il demande

Une installation neuve affiche **{{label backup.pausedForKeyAction}}** et t'indique que les sauvegardes attendent que tu le fasses. Ce n'est pas du harcèlement. Chaque sauvegarde est scellée avec une clé de récupération, et une sauvegarde que tu ne peux pas ouvrir n'est pas une sauvegarde. Enregistre la clé une fois et la sauvegarde en attente s'exécute. Un export fait avant est un fichier que tu choisis, et seule sa forme chiffrée a besoin de la clé. [La clé de récupération](../recovery-key/) explique comment faire.

## Ensuite, active-la

**{{label backup.autoBackup}}** sauvegarde chaque jour après la synchronisation. Les noms de tes sections, tes modifications et tes réglages y sont toujours. Les fichiers d'activités, les flux et le bien-être sont des choix distincts sous **{{label backup.sectionDestinations}}**.

{{walk backup-destinations}}

Une sauvegarde ne va que là où tu la diriges : cet appareil, un dossier, un serveur WebDAV ou Nextcloud, ou Google Drive. Sur un iPhone, iCloud Drive est aussi proposé, pour les noms, les sections et les réglages seulement, puisqu'Apple n'autorise pas les données de santé et de forme dans iCloud.

La copie sur l'appareil est celle à retenir. Sur un iPhone, elle est gardée dans l'app : désinstaller Veloq la supprime, et c'est la sauvegarde propre à l'iPhone qui la transporte vers un nouvel iPhone. Sur Android, elle est désactivée tant que tu ne l'actives pas, puis elle va par défaut dans Documents/Veloq, ce qui survit à une désinstallation mais pas à la perte du téléphone, et rien sur un téléphone Android ne passe sur un nouveau. Un dossier, un serveur ou Drive survit à la perte du téléphone, alors ajoutes-en un. Drive n'existe que sur Android et ses sauvegardes ne peuvent pas être restaurées sur un iPhone : choisis donc un dossier ou un serveur si tu risques de changer de plateforme.

## Rattrapage

Depuis la version 0.5, Veloq conserve sur ton téléphone le fichier d'origine de chaque activité, pour que ta bibliothèque t'appartienne et reste sauvegardable. Tant que des fichiers sont dus, **{{label backup.catchUpTitle}}** le dit et donne le rythme. Ils arrivent quelques-uns à la fois, en arrière-plan, et rien d'autre ne les attend.

## Deux choses à faire d'abord

1. Enregistre la clé de récupération.
2. Ajoute une destination qui n'est pas le téléphone.

## Quand ça a l'air de coincer

Une sauvegarde qui échoue en donne la raison sur cet écran. [Quand quelque chose ne va pas](../when-something-goes-wrong/) explique chaque message.
