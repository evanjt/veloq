---
title: Une montre Garmin sur un câble
description: Lire les activités directement depuis une montre Garmin branchée à un téléphone Android, ce que veut dire chaque message, et ce qu'elle ne peut pas faire.
sidebar:
  order: 4
translatedFrom: fb3b09860c309c4b0d2b4db0814d61ab3181f45d
claims:
  - says: Watch import is an experimental feature, off until turned on, and Android only.
    proof: src/features/settings/lib/experimentalFeatures.ts#EXPERIMENTAL_FEATURES
  - says: Veloq reads the watch and never writes to it.
    proof: src/features/settings/components/WatchImportPage.tsx
  - says: The watch screen says one line for each state of the watch, and offers the action that state allows.
    proof: src/features/settings/lib/watchImportLines.ts#watchImportAction
  - says: A watch that stays getting ready past the limit gets a line that says how to reseat it.
    proof: src/features/settings/lib/watchImportLines.ts#PREPARING_SLOW_MS
  - says: A read keeps going with Veloq closed or the screen left, and Cancel stops it after the file in hand.
    proof: modules/veloq-usb-watch/android/src/main/java/com/veloq/usbwatch/WatchReadService.kt
  - says: With the feature off, a listed watch posts one offer in the notification panel, and the phone's device list is the only thing read.
    proof: src/features/settings/lib/notifications/watchCableNotice.ts
  - says: The watch mark in the title bar shows while the feature is on, outside demo, on Android, with a watch on the cable.
    proof: src/shared/ui/WatchCableHeaderItem.tsx
  - says: The watch screen lists the files the library lacks, and counts those it probably holds already.
    proof: src/features/settings/lib/watchImport.ts#splitWatchAnswers
---

Une montre Garmin peut passer ses fichiers d'activité au téléphone par son câble de charge. Veloq les lit, garde ceux qui manquent à ta bibliothèque, et le fait sans que la montre ait d'abord synchronisé vers quoi que ce soit. C'est pratique pour la sortie qui n'a jamais atteint Garmin Connect, et pour un voyage sans réseau.

## Ce qu'il te faut

- un téléphone Android et le câble livré avec la montre, avec un adaptateur si le téléphone a un autre port
- une montre Garmin réglée sur le mode USB **téléphone** ou **MTP**, pas stockage de masse
- la fonction activée : ouvre **{{label experimental.title}}** dans le groupe **{{label about.developer}}** des Réglages et active **{{label experimental.usbWatch.title}}**

Sans aucun compte, le premier écran a une ligne, **{{label login.startWatch}}**, qui amène les activités de la montre par câble. {{label login.watchBrings}}

C'est un aperçu, donc c'est désactivé tant que tu ne l'actives pas. Désactivé, avec une montre Garmin branchée, le panneau de notifications le propose une fois, et un appui l'active et ouvre l'écran de la montre. Cette proposition lit seulement la liste des appareils connectés du téléphone, et rien d'autre.

## Lire la montre

Branche la montre. Un repère de montre apparaît dans la barre de titre tant qu'elle est sur le câble, et il ouvre l'écran de la montre, intitulé **{{label watchImport.title}}**.

{{walk watch-import}}

La première fois, enregistre l'activité sur la montre et laisse-la d'abord synchroniser, puis appuie sur **{{label watchImport.action.connect}}**. Android demande de laisser Veloq utiliser l'appareil. Veloq lit alors la liste des fichiers de la montre, met de côté ceux que la bibliothèque a déjà, et montre le reste sous **{{label watchImport.listTitle}}**. Choisis-en quelques-uns ou prends tout, et Veloq les copie et les importe comme n'importe quel autre fichier.

Une montre peut mettre jusqu'à {{fact watch.gettingReadySeconds}} secondes à être prête, donne-lui donc une minute avant de t'agiter.

Une lecture continue si tu quittes l'écran ou fermes Veloq. Les fichiers déjà copiés sont gardés, donc un câble débranché en cours de route te coûte le fichier en cours et rien de plus. **{{label watchImport.action.cancel}}** arrête après le fichier en cours.

## Ce que veut dire chaque message

| L'écran dit | Ce que ça veut dire | Que faire |
|---|---|---|
| {{label watchImport.line.absent}} | Rien sur le câble que le téléphone reconnaisse. | Vérifie que le câble transporte des données, pas seulement du courant. |
| {{label watchImport.line.preparing}} | La montre s'ouvre au téléphone. | Attends. |
| {{label watchImport.line.preparingSlow}} | Elle n'a pas répondu à temps. | Fais ce qu'il dit : rebranche le câble et vérifie le mode USB de la montre. |
| {{label watchImport.line.needsTap}} | Android n'a pas encore laissé entrer Veloq. | Appuie sur {{label watchImport.action.connect}} et accepte. |
| {{label watchImport.line.busy}} | La montre utilise son propre stockage, par exemple pour enregistrer une activité. | Attends, puis réessaie. |
| {{label watchImport.line.ready}} | Tout est en place. | Appuie sur {{label watchImport.action.read}}. |
| {{label watchImport.line.finished}} | Les fichiers demandés sont copiés. | Débranche, ou lis encore. |
| {{label watchImport.line.stalled}} | La montre s'est tue en pleine lecture. | Rebranche le câble et réessaie une fois. |
| {{label watchImport.line.unsupported}} | Veloq n'a pas pu parler à cette montre. | Règle son mode USB sur téléphone ou MTP. |
| {{label watchImport.line.off}} | Deux échecs de suite, donc la fonction s'est désactivée d'elle-même. | Appuie sur {{label watchImport.action.turnOn}} quand tu veux réessayer. |

## Sécurité

Veloq lit seulement ta montre. Il n'y écrit rien et n'y supprime rien.

Toute connexion USB à une montre peut tout de même la redémarrer ou interrompre un enregistrement en cours, quoi qu'il y ait à l'autre bout. Enregistre l'activité et synchronise la montre avant de la brancher.

## Ce que ça ne peut pas faire

- Ça ne marche pas sur iPhone.
- Ça n'atteint pas une montre que le téléphone voit comme un disque. Règle plutôt la montre sur son mode téléphone ou MTP.
- Ça lit les activités. Le sommeil et la variabilité de la fréquence cardiaque ont pu déjà quitter la montre, donc ils viennent de ta clé Garmin ou d'une autre source, pas du câble.

Une activité que la montre détient apparaît dans sa liste **{{label activity.places.title}}** sous **{{label activity.places.watch.name}}**, dans [dans une activité](../../activities-and-the-map/inside-an-activity/). Les autres voies Garmin sont dans [Garmin](../garmin/).
