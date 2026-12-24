---
title: Sauvegarde et confidentialité
description: Garder ta bibliothèque en sécurité, la passer sur un autre téléphone, la sortir, et la supprimer.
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

Ta bibliothèque vit sur ton téléphone : il en est donc la seule copie, tant que tu n'en fais pas une autre. Ce thème explique comment en faire une, comment la récupérer, comment la sortir et comment la supprimer.

Rien ici ne demande de compte chez nous. Nous ne détenons pas ton entraînement. L'endroit où va une sauvegarde, c'est toi qui le choisis.

## Commencer ici

- [En cinq minutes](in-five-minutes/) : l'écran Sauvegarde et restauration, et la seule chose qu'il te demande d'abord.
- [La clé de récupération](recovery-key/) : ce que c'est, où la garder et ce qui se passe sans elle.
- [Passer à un autre téléphone](moving-phones/) : retrouver ta bibliothèque.
- [Si ton téléphone est perdu](if-your-phone-is-lost/) : quoi couper, et dans quel ordre, quand le téléphone a disparu.
- [Exporter tes données](exporting/) : un fichier que tu peux garder, ouvrir sur un ordinateur ou confier à quelqu'un.
- [Laisser ton domicile de côté](leaving-home-out/) : garder l'endroit où tu habites hors d'un tracé partagé.
- [Supprimer tes données](deleting/) : se déconnecter, et effacer la bibliothèque.
- [Le certificat d'un serveur à la maison](home-server-certificate/) : faire confiance au certificat d'un serveur WebDAV ou Nextcloud chez toi.
- [Quand quelque chose ne va pas](when-something-goes-wrong/) : les messages qu'une sauvegarde peut afficher, et ce que chacun signifie.
