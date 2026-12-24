---
title: Supprimer tes données
description: Se déconnecter, supprimer la bibliothèque sur ce téléphone, et ce que chaque geste conserve.
sidebar:
  order: 7
translatedFrom: 931148c869378258849ffba3edf4ef9d771136ad
claims:
  - says: Remove this source takes one source off the library and keeps every activity and figure it brought.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/library/sources.rs#remove_source
  - says: With no other source connected, Sign out keeps the library on the phone and removes the credentials of the source it signed in through.
    proof: src/shared/app/AuthStore.ts#signOut
  - says: With another source connected, Sign out removes the source it signed in through and the library stays open on the others.
    proof: src/shared/app/AuthStore.ts#signOut
  - says: Removing intervals.icu can also end Veloq's access at intervals.icu, and the confirm says so.
    proof: src/shared/app/AuthStore.ts#removeSource
  - says: The confirm for Sign out names the source it removes and the sources that stay.
    proof: src/features/settings/components/LibraryActionsSection.tsx#LibraryActionsSection
  - says: Delete library signs out and deletes the library on the phone, and the confirm lists what comes back, what is deleted and what is kept.
    proof: src/shared/storage/wipeInventory.ts#WIPE_INVENTORY
  - says: Recordings made on the phone are kept by a wipe.
    proof: src/shared/storage/wipeInventory.ts#WIPE_INVENTORY
  - says: The confirm names the backups already saved to a folder, a server, Google Drive or iCloud Drive, which the wipe leaves where they are.
    proof: src/shared/storage/wipeInventory.ts#savedElsewhereText
  - says: Delete library offers to back up first.
    proof: src/features/settings/components/LibraryActionsSection.tsx#backUpFirst
---

Il y a trois gestes, et seul le dernier supprime ta bibliothèque.

{{gallery library-actions signed-in}}

## {{label sources.remove}}

Retire une source de la bibliothèque : intervals.icu, une clé Garmin, des fichiers importés, ou la réserve de santé du téléphone. Chaque activité et chaque chiffre qu'elle a apportés restent dans la bibliothèque et comptent toujours dans tes sections, tes records et ta carte de chaleur. La confirmation nomme ce qui s'arrête, comme les séances planifiées, les envois et les alertes quand Veloq est fermé. Retirer intervals.icu peut aussi mettre fin à l'accès de Veloq chez intervals.icu, et la confirmation le dit.

## {{label settings.signOut}}

Te déconnecte de la source par laquelle tu t'es connecté. Sans autre source connectée, tes activités, tes sections et tes réglages restent sur le téléphone : te reconnecter au même compte est donc rapide et fonctionne sans réseau.

Avec une autre source connectée, la déconnexion retire la source par laquelle tu t'es connecté, comme le fait {{label sources.remove}}. La bibliothèque reste ouverte sur les autres, et la confirmation les nomme.

## {{label settings.deleteLibrary}}

Te déconnecte et supprime la bibliothèque sur ce téléphone. C'est irréversible. Avant de faire quoi que ce soit, il affiche une liste en quatre parties :

- ce qui revient quand tu te reconnectes, comme les activités d'intervals.icu et les sections trouvées dedans ;
- ce qui est supprimé définitivement, comme tes modifications d'activités, les étiquettes, les seuils et les zones, les noms et modifications de sections, la configuration des sauvegardes, la clé de récupération des sauvegardes, les capteurs appairés, les séances de renforcement et les navigateurs liés ;
- ce qui reste sur le téléphone, c'est-à-dire les activités que tu y as enregistrées ;
- les sauvegardes déjà enregistrées dans un dossier, sur un serveur, sur Google Drive ou sur iCloud Drive, que l'effacement laisse où elles sont. La liste ne les nomme que lorsqu'une sauvegarde se trouve à l'un de ces endroits.

Lis la partie du milieu. C'est celle qui compte. Si tu veux une copie d'abord, la confirmation propose une sauvegarde préalable, puis te redemande. Si une sauvegarde se trouve déjà dans un dossier, sur un serveur, sur Google Drive ou sur iCloud Drive, et que tu n'as pas retapé ta clé de récupération pour la vérifier, la confirmation propose plutôt **{{label alerts.disconnectAndClearShowKey}}** d'abord. Enregistre la clé avant de supprimer, parce que le téléphone l'oublie et qu'une sauvegarde gardée ailleurs ne s'ouvre qu'avec une copie que tu as mise de côté. Pour voir ce que contient une sauvegarde et où elle va, ouvre **{{label backup.title}}**.

{{walk settings-backup}}

## Ce que cela n'atteint pas

Une sauvegarde que tu as déjà placée dans un dossier, sur un serveur, sur Google Drive ou sur iCloud Drive reste là où tu l'as mise. Se déconnecter de Google Drive laisse les sauvegardes sur place, et Veloq reste listé dans les connexions de ton compte Google jusqu'à ce que tu l'y retires. C'est le retirer, ou supprimer les données cachées de l'app dans les réglages de Drive, qui supprime les sauvegardes. Supprime-les là où elles sont.

Les données que nous détenons sont minimes : le proxy de connexion et le jeton de notification de ton appareil. [Supprimer tes données Veloq](/delete-data/) explique comment demander leur suppression.
