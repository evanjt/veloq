---
title: Si ton téléphone est perdu
description: Quoi couper, et dans quel ordre, quand un téléphone contenant ta bibliothèque est perdu ou volé.
sidebar:
  order: 9
translatedFrom: 2c85a7474d4ba052aa2a597688cc562942ffee26
claims:
  - says: Nobody can reach into a lost phone from outside, Veloq included.
    proof: site/static/privacy/index.html
  - says: Find My and Find My Device are the platform's own services. Erasing the phone removes Veloq and the library on it.
    proof: site/static/privacy/index.html
  - says: Removing Veloq in intervals.icu settings stops the phone reading your account, and does not delete your activities there.
    proof: site/static/privacy/index.html
  - says: The WebDAV login for automatic backup is kept on the phone, so a new password stops it writing there.
    proof: src/features/settings/lib/autobackup/backends/webdavBackend.ts
  - says: Removing Veloq at Google gives back the Drive access automatic backup uses. Backups already written stay in Drive.
    proof: src/features/settings/lib/autobackup/backends/googleDriveBackend.ts#forgetGoogleDrive
  - says: A Garmin Personal key signs the phone in to Garmin, and is deleted at Garmin.
    proof: src/features/auth/lib/garminSignIn.ts
  - says: A computer linked to the phone stays linked until it is unlinked on that computer.
    proof: web/connect/UnlinkDialog.tsx
  - says: A restore brings back the library from a destination you set up, or from a backup file.
    proof: src/features/settings/components/backup/BackupRestore.tsx
  - says: Changing the recovery key keeps the old key in use until the new one is saved.
    proof: src/features/settings/lib/backup/backupKey.ts#changeRecoveryKey
  - says: A file exported or copied before the change still opens with the old key.
    proof: src/i18n/locales/en-GB.json#recoveryKeyChangeMessage
  - says: A lost recovery key leaves nobody able to open the backups it sealed, Veloq included.
    proof: src/i18n/locales/en-GB.json#recoveryKeyLostFinal
  - says: On a first launch, Start without it begins an empty library, and activities come back from the sources you connect.
    proof: src/i18n/locales/en-GB.json#recoveryKeyStartWithoutNote
---

Fais ceci dans l'ordre. Chaque étape ferme une porte que le téléphone perdu peut encore franchir. Le téléphone lui-même passe en premier, parce que seule la plateforme peut l'atteindre.

## Dans l'ordre

1. **Verrouille ou efface le téléphone.** Utilise Localiser sur un iPhone, ou Localiser mon appareil sur Android. Effacer le téléphone supprime Veloq et la bibliothèque qu'il contient.
2. **Retire Veloq dans les réglages d'intervals.icu.** Le téléphone peut lire ton compte tant que tu ne l'as pas fait. Tes activités restent dans intervals.icu, intactes.
3. **Change le mot de passe de ton serveur WebDAV.** Passe cette étape si tu ne sauvegardais pas sur un serveur WebDAV. La sauvegarde automatique garde l'identifiant sur le téléphone.
4. **Retire Veloq de ton compte Google.** Passe cette étape si tu ne sauvegardais pas sur Google Drive. Les sauvegardes déjà écrites restent dans ton Drive tant que tu ne les supprimes pas.
5. **Supprime la clé Garmin chez Garmin.** Passe cette étape si tu ne t'es pas connecté à Garmin avec une clé. La clé est conservée sur le téléphone.
6. **Dissocie l'ancien téléphone sur chaque ordinateur.** Ouvre la liste des appareils dans [Connect](../../connect/linking-a-computer/) sur chaque ordinateur qui était lié, et dissocie le téléphone à cet endroit.
7. **Restaure sur le nouveau téléphone.** Connecte-toi, puis suis [Passer à un autre téléphone](../moving-phones/). Restaure une fois que le téléphone perdu ne peut plus écrire dans ta sauvegarde.
8. **Remplace la clé de récupération si elle était gardée sur le téléphone perdu.** Crée une nouvelle clé après la restauration. Les sauvegardes continuent d'utiliser l'ancienne clé jusqu'à ce que la nouvelle soit enregistrée. Un fichier que tu as exporté ou copié ailleurs s'ouvre toujours avec l'ancienne clé.

## Ce qui ne peut pas être défait

Personne ne peut atteindre un téléphone perdu de l'extérieur. Veloq ne peut ni l'effacer, ni le verrouiller, ni l'arrêter d'ici. Les étapes ci-dessus ferment ce que le téléphone peut atteindre. Elles ne retirent pas ce que le téléphone contient déjà.

Si la clé de récupération n'était gardée que sur le téléphone perdu, personne ne peut ouvrir les sauvegardes qu'elle a scellées. Veloq non plus.

## Repartir sans la clé

Sur un nouveau téléphone, Veloq demande la clé de récupération quand il trouve une sauvegarde scellée. Si tu n'as pas la clé, choisis **Je n'ai pas cette clé**, puis **Démarrer sans**. Veloq démarre avec une bibliothèque vide et rien n'est supprimé. Les activités reviennent d'intervals.icu et des autres sources que tu connectes. Les modifications, les noms de sections et les réglages que seule cette sauvegarde contenait, non. La sauvegarde reste où elle est, donc une clé retrouvée plus tard peut encore l'ouvrir depuis les Réglages.
