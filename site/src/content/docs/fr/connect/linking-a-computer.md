---
title: Lier un ordinateur
description: Scanne un code et un navigateur peut lire ta bibliothèque. Quoi toucher de chaque côté, ce qu'on te demande, et comment défaire.
sidebar:
  order: 2
translatedFrom: 295030c1752493f652d1075a93468799bcc89471
claims:
  - says: A removed computer's name and its changes stay for ninety days unless cleared, and its deletes, imports and exports stay for ninety days.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/link/devices.rs#REMOVED_KEEP_DAYS
  - says: Connect is not behind an experimental switch, and Linked devices is always in Settings.
    proof: src/features/settings/screens/SettingsTabScreen.tsx
  - says: A link code lasts two minutes and can be used once.
    proof: modules/veloqrs/rust/veloq-link/src/pairing.rs#PAIRING_TTL_SECS
  - says: A link lapses after thirty days without a connection, and each connection renews it.
    proof: modules/veloqrs/rust/veloq-link/src/pairing.rs#LINK_TTL_SECS
  - says: The phone asks what the browser may do before anything is shared, reading is always given, and deleting starts off.
    proof: src/features/settings/components/PairingAskSheet.tsx
  - says: The page keeps a copy of the library in the browser unless the athlete turns that off, and anyone who can use that browser can read it.
    proof: web/connect/session.ts#KEEP_COPY
  - says: A browser that is unlinked from the page can also be removed from the phone, and the phone can remove it on its own.
    proof: web/connect/shell/AccountMenu.tsx
  - says: The page says to use a current Chrome, Edge or Firefox where it cannot link.
    proof: src/i18n/locales/en-GB.json#unsupported
  - says: A day after a computer is linked, the phone posts one notification that names it and when it was linked, and removing the computer cancels that notification.
    proof: src/features/settings/lib/notifications/notificationService.ts#scheduleLinkNotice
---

Connect met ta bibliothèque dans un navigateur sur un ordinateur, tandis que la bibliothèque elle-même reste sur ton téléphone. Lier est la seule étape qui doit venir d'abord. Ça prend une minute, et il n'y a aucun compte à créer.

## Sur l'ordinateur

Ouvre **veloq.fit/connect** dans un Chrome, Edge ou Firefox récent. La page affiche un code QR et trois étapes.

{{walk connect-link}}

## Sur le téléphone

Ouvre **{{label settings.groupKeeps}}** dans les Réglages, puis **{{label remoteLink.title}}**.

{{walk settings-linked-devices}}

Touche **{{label remoteLink.link}}**. L'appareil photo s'ouvre sous le nom **{{label remoteLink.scanTitle}}**. Pointe-le vers le code sur l'ordinateur. Le téléphone accepte un code pendant {{fact link.pairingSeconds}} secondes et une seule fois. La page en dessine un nouveau pendant qu'elle attend, et un code déjà utilisé ou périmé est refusé.

## Ce qu'on te demande

Avant que quoi que ce soit soit partagé, le téléphone demande ce que le navigateur peut faire. La lecture de ta bibliothèque est toujours accordée. Les autres sont des interrupteurs, affichés pour les droits que le navigateur a demandés, et la page les demande tous. Modifier et importer sont activés au départ, et supprimer est désactivé :

- **{{label remoteLink.allowEdit}}** lui permet de renommer et de modifier les réglages et les sections.
- **{{label remoteLink.allowImport}}** lui permet d'importer des fichiers d'activités.
- **{{label remoteLink.allowDelete}}** lui permet de supprimer des sections, des séances de renforcement et des étiquettes. Aucun droit ne supprime une activité.

Touche **{{label remoteLink.confirm}}** pour lier, ou **{{label remoteLink.decline}}** pour arrêter. Le navigateur est nommé d'après sa marque et son système, par exemple Chrome sur Windows. Tu peux le renommer ensuite.

Une fois la liaison faite, le téléphone peut te demander si Veloq peut envoyer des notifications. C'est ainsi qu'un navigateur lié demande au téléphone ce qui a changé quand Veloq n'est pas ouvert.

Un jour après la liaison d'un ordinateur, le téléphone envoie une notification qui le nomme et indique le jour où il a été lié. La toucher ouvre la page de cet ordinateur, où se trouve {{label remoteLink.remove}}. Retirer l'ordinateur annule la notification.

## Ce qu'il peut voir

Un navigateur lié peut lire tout ce qui, dans ta bibliothèque, est permis par ses droits, et le téléphone montre qui lit pendant que ça se passe. Il n'y a aucune copie sur un serveur Veloq. Par défaut, la page garde une copie dans le navigateur pour qu'elle s'ouvre encore quand le téléphone est loin, et le menu du compte a un interrupteur pour n'en garder aucune. La copie est chiffrée sous une clé gardée dans le même stockage du navigateur : elle est aussi privée que le compte et le disque de cet ordinateur, et quiconque peut utiliser ce navigateur peut la lire. Sur un ordinateur partagé, lie pour une seule séance ou désactive la copie. Le détail de ce qui traverse la liaison est dans [ce que la liaison envoie](../advanced/what-the-link-sends/).

## Combien de temps elle dure

Une liaison expire après {{fact link.idleDays}} jours sans connexion, et chaque connexion la renouvelle. Un ordinateur que tu utilises chaque semaine reste lié. Un ordinateur que tu laisses de côté pendant une saison demande un nouveau scan.

## Retirer une liaison

Chaque côté peut y mettre fin.

- Sur l'ordinateur, ouvre le menu du compte et choisis **{{label connectPage.unlink}}**. Tant que le téléphone est connecté, une boîte propose de le retirer aussi du téléphone ; sinon le téléphone abandonne le navigateur quand sa liaison expire, ou tu l'y retires. La page efface ses clés et sa copie dans les deux cas.
- Sur le téléphone, ouvre **{{label remoteLink.title}}**, choisis l'appareil puis **{{label remoteLink.remove}}**. La page efface sa copie la prochaine fois qu'elle joint le téléphone, ou quand la liaison expire.

Rien n'est supprimé sur ton téléphone dans les deux cas.

Un ordinateur retiré passe sous **{{label remoteLink.removedTitle}}** au bas de la liste, avec ce qu'il a modifié. Son nom reste jusqu'à {{fact link.removedKeepDays}} jours, sauf si tu touches **{{label remoteLink.removedClear}}**. Les suppressions, les imports et les exports qu'il a faits restent aussi {{fact link.removedKeepDays}} jours.

## Si elle ne se fait pas

Voir [quand la liaison ne se fait pas](../when-the-link-does-not-form/).
