---
title: Quand quelque chose ne va pas
description: Ce que signifient les messages de sauvegarde et de restauration, et que faire pour chacun.
sidebar:
  order: 8
translatedFrom: 7b6635bd70463dba5a1b765c50c1e8dc372394dc
claims:
  - says: A failed backup says why on the Backup & restore screen, with the time of the last failed attempt.
    proof: src/features/settings/lib/backup/backupFailure.ts
  - says: A server that did not respond or could not be reached is tried again later.
    proof: src/i18n/locales/en-GB.json#backupFailedServer
  - says: A wrong key does not open a backup, and nothing is changed.
    proof: src/i18n/locales/en-GB.json#recoveryKeyWrong
  - says: A destination that has not answered for three days is named on the Backup & restore screen with the day it last answered.
    proof: src/features/settings/components/BackupStatusLine.tsx
---

Ouvre **{{label backup.title}}**. Un échec s'affiche sur la destination concernée, avec le jour de la dernière tentative.

{{walk settings-backup}}

## Les sauvegardes sont en pause

**{{label backup.pausedForKey}}.** Ouvre [la clé de récupération](../recovery-key/) et enregistre-la.

## Une destination est refusée

- **Le serveur a rejeté ton nom d'utilisateur ou ton mot de passe.** Modifie la destination et teste à nouveau la connexion.
- **Le serveur n'a pas trouvé le dossier de sauvegarde.** L'adresse du serveur est fausse. Vérifie-la.
- **Le serveur n'a plus de place.** Libère de la place, ou choisis une autre destination.
- **Google Drive te demande de te reconnecter.** Touche **{{label backup.carrierGoogleDriveSignIn}}** à côté de Google Drive.
- **Veloq n'arrive plus à joindre le dossier de sauvegarde.** Choisis à nouveau le dossier.
- **Veloq n'a pas pu écrire la sauvegarde sur ce téléphone.** Le téléphone est plein. Libère du stockage, puis sauvegarde.

## Il va réessayer

**Le serveur n'a pas répondu** et **Veloq n'a pas pu joindre le serveur** ne sont pas de ta faute, et n'exigent rien de toi. Veloq réessaie plus tard. Il en va de même pour une sauvegarde qu'il a écrite mais n'a pas pu relire pour la vérifier.

Une courte panne n'est pas affichée. Si une destination n'a pas répondu depuis trois jours ou plus, l'écran Sauvegarde et restauration la nomme sur une ligne à part avec le jour de sa dernière réponse, et l'échec s'affiche sur cette destination. La ligne du haut ne nomme que les endroits qui détiennent la copie la plus récente. Dès que la destination répond à nouveau, sa ligne et l'échec disparaissent. La ligne de la sauvegarde sur l'écran des tâches en arrière-plan donne la même réponse : elle attend tant qu'une copie est due et n'a besoin de toi que pour un échec que cet écran nomme.

## Une restauration n'a pas abouti

- **Cette clé n'ouvre pas cette sauvegarde.** La clé que tu as tapée n'est pas celle qui l'a scellée. Si tu as changé de clé, la sauvegarde peut dater d'avant. Essaie l'ancienne.
- **Cette sauvegarde appartient à un autre compte.** Connecte-toi à ce compte pour la restaurer.
- **Le fichier de sauvegarde est vide ou absent.** Le fichier n'est pas arrivé entier. Récupère-le à nouveau.

Rien d'une restauration interrompue n'est appliqué. Elle reprend d'elle-même au lancement suivant, ou tu peux **{{label backup.discardImport}}** et ta bibliothèque reste telle quelle.
