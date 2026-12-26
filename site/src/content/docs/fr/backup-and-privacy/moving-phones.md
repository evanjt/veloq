---
title: Passer à un autre téléphone
description: Retrouver ta bibliothèque sur un nouveau téléphone, depuis une destination ou un fichier.
sidebar:
  order: 4
translatedFrom: 83d61349ec3a0d91b8f1a6056f387ad43d17904f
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

Il te faut deux choses sur le nouveau téléphone : ta connexion, et la clé de récupération. Récupère la clé avant d'effacer l'ancien.

## La voie facile

Connecte-toi sur le nouveau téléphone, ou démarre sans compte. Si Veloq trouve une sauvegarde, une carte dans le fil le dit et montre quand elle a été écrite. Rien n'est appliqué tant que tu n'as pas dit oui. Si tu dis non, tu peux restaurer à tout moment depuis **{{label backup.title}}**.

Si la sauvegarde est scellée, Veloq demande la clé de récupération. Tape-la avec ou sans les espaces.

## Restaurer à la main

Ouvre **{{label backup.sectionRestore}}**.

{{walk backup-restore}}

- **{{label backup.importBackup}}** ouvre un fichier de sauvegarde que tu as enregistré.
- **{{label backup.history}}** liste les sauvegardes de chaque destination que tu as configurée. Configure d'abord le même endroit sur le nouveau téléphone, puis touche **{{label backup.restoreFromDestination}}**.

La copie sur l'appareil ne figure pas dans cette liste. Sur un iPhone, elle revient toute seule, sur un nouveau téléphone, depuis la sauvegarde propre à l'iPhone. Sur Android, rien sur le téléphone ne passe sur un nouveau : ajoute plutôt un dossier, un serveur ou Google Drive. Pour restaurer sur un téléphone qui contient déjà une bibliothèque, ajoute un dossier ou un serveur et importe depuis là.

Google Drive n'est proposé que sur Android, et ses sauvegardes se trouvent dans un dossier que seul Veloq peut ouvrir. Elles ne peuvent pas être restaurées sur un iPhone. Si tu risques de passer d'Android à un iPhone, ajoute un dossier ou un serveur en plus de Drive. Tes activités se synchronisent de toute façon à nouveau depuis intervals.icu ou Garmin.

## Ce qui revient

La restauration remplace tes réglages et les noms de tes sections par ceux de la sauvegarde. Tes activités reviennent de là où elles venaient, intervals.icu ou Garmin, au fil de la nouvelle synchronisation, et les noms de tes sections les retrouvent à mesure qu'elles arrivent. Les activités qu'aucune source connectée ne détient ne sont dans la sauvegarde que si tu as activé les données d'activités sous **{{label backup.sectionDestinations}}**.

Chaque téléphone garde sa propre bibliothèque. Les noms, les sections, les étiquettes et les appairages d'haltères que tu modifies sur un téléphone n'atteignent pas l'autre. Les activités, si, par les services que tu connectes.

## Une sauvegarde d’une autre bibliothèque sur le téléphone

Si le téléphone garde déjà une sauvegarde d’une autre bibliothèque, Veloq suspend les siennes pour ne pas l’écraser. Elle n’est jamais proposée sur le fil d’une bibliothèque en cours d’usage. Ouvre **{{label backup.title}}** : elle y figure sous **{{label backup.foreignRecordTitle}}**. **{{label backup.foreignRecordRestore}}** l’ouvre et demande avant de remplacer quoi que ce soit. **{{label backup.foreignRecordReplace}}** redemande, puis laisse la prochaine sauvegarde l’écraser.

## Une chose qu'elle ne transporte pas

Une sauvegarde ne contient jamais l'emplacement de ton domicile. Après une restauration, Veloq t'indique que le domicile a été laissé de côté et propose **{{label backup.setExportHome}}**. Tant que tu ne l'as pas redéfini, les exports omettent le début et la fin de chaque activité. [Laisser ton domicile de côté](../leaving-home-out/) explique pourquoi.
