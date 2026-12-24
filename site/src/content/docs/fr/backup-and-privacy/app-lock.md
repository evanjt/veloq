---
title: Le verrou de l'app
description: Ce que le verrou de l'app bloque, ce qu'il laisse ouvert, et comment l'activer.
sidebar:
  order: 10
translatedFrom: 5d68c35dbb147de0a785473d1eacc38f271d8732
claims:
  - says: App lock asks the phone's own unlock, and Veloq keeps no passcode of its own.
    proof: src/shared/app/deviceAuthentication.ts#appUnlock
  - says: Turning the lock on or off, or choosing a longer time away, asks for the unlock first, and a refusal changes nothing.
    proof: src/features/settings/components/AppLockSection.tsx#AppLockSection
  - says: The lock is a cover over the screens. The library file is plain SQLite and is not encrypted by the app.
    proof: modules/veloqrs/rust/veloqrs/Cargo.toml
  - says: The recorder is never covered, so a recording can be paused and saved while Veloq is locked.
    proof: src/shared/app/appLock.ts#lockCovers
  - says: A linked computer or browser can read while Veloq is locked, and cannot write until it is unlocked.
    proof: src/shared/app/appLock.ts#isFrontUnlocked
  - says: On Android 12 and older the lock blocks screenshots of Veloq while it is on.
    proof: modules/veloq-app-lock/android/src/main/java/com/veloq/applock/PictureRule.kt#pictureRule
  - says: With no screen lock set, the library and the recovery key are open to anyone holding the phone.
    proof: src/features/settings/hooks/useScreenLock.ts#useScreenLock
  - says: The storage note and the recovery key screen say whether the phone has a screen lock, and say nothing when the lock cannot be read.
    proof: src/features/settings/components/StorageStatsPanel.tsx#DeviceLockLine
---

Le verrou de l'app te demande ton visage, ton empreinte ou le code du téléphone quand tu ouvres Veloq. Il est désactivé tant que tu ne l'actives pas, et rien dans Veloq ne te le demande.

## L'activer

Ouvre **{{label settings.title}}**, puis **{{label appLock.settings.title}}** sous **{{label settings.groupKeeps}}**. Active **{{label appLock.settings.switch}}**.

{{walk settings-app-lock}}

Le téléphone commence par vérifier que c'est bien toi. Le désactiver, ou choisir un délai d'absence plus long, redemande la confirmation. Si tu refuses, rien ne change. Un téléphone sans verrouillage d'écran ne peut pas l'utiliser : commence par définir un code, un PIN ou un schéma.

Choisis combien de temps Veloq peut rester en arrière-plan avant de redemander : à chaque retour, ou après 1, 5 ou 15 minutes. Par défaut, c'est 1 minute. Fermer l'app redemande toujours.

## Ce qu'il bloque

Quelqu'un qui tient ton téléphone déverrouillé ne peut pas fouiller dans Veloq. Les écrans sont masqués, tout comme l'aperçu de Veloq dans le sélecteur d'applications.

## Ce qu'il ne bloque pas

- **Les fichiers.** Il masque les écrans. Il ne chiffre pas la bibliothèque sur le téléphone.
- **L'enregistrement.** L'enregistreur n'est jamais recouvert. Tu peux mettre en pause, arrêter et enregistrer une activité sans déverrouiller. Les réglages des capteurs et du stockage, eux, attendent.
- **Les widgets et les notifications.** Ils montrent ce que tu as choisi pour eux.
- **Les ordinateurs et navigateurs liés.** Ils peuvent toujours lire. Ils ne peuvent rien modifier tant que tu n'as pas déverrouillé Veloq.
- **Les captures d'écran sur Android 12 et antérieur.** Tant que le verrou est actif, le téléphone ne peut pas en faire de Veloq. Les versions plus récentes d'Android ne sont pas concernées.

## Le verrou du téléphone et la bibliothèque

Veloq ne chiffre pas le fichier de la bibliothèque. C'est le verrouillage d'écran de ton téléphone qui le protège de quiconque ramasse l'appareil. La note sous la barre de stockage dans **{{label settings.storage}}** indique dans quel cas tu te trouves.

Sans verrouillage d'écran, quiconque tient le téléphone peut ouvrir Veloq et lire la bibliothèque. Cette personne peut aussi afficher la clé de récupération, qui ne demande rien. Définis un code, un PIN ou un schéma pour l'empêcher.

Le verrou n'arrête pas ceci :

- **Un téléphone rooté**, ou un logiciel qui a les mêmes accès que Veloq.
- **Un logiciel qui s'exécute en tant que Veloq.** Il peut lire ce que Veloq peut lire.
- **Du matériel spécialisé**, utilisé sur un téléphone déverrouillé depuis son dernier redémarrage.

## Le verrou propre à l'iPhone

Un iPhone récent peut aussi exiger Face ID pour n'importe quelle app, depuis l'écran d'accueil. Ce verrou est distinct de celui-ci. Il garde aussi le contenu de l'app hors des aperçus de notifications, ce que décrit le guide d'Apple sur [verrouiller ou masquer une app](https://support.apple.com/guide/iphone/lock-or-hide-an-app-iph00f208d05/ios). Le verrou de Veloq ne touche pas aux notifications.
