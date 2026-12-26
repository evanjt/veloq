---
title: Retirer une source
description: Ce que retirer une source arrête, ce qu'elle garde, et l'unique chose qu'elle supprime.
sidebar:
  order: 6
translatedFrom: a22c3b9e0613afdae6a3437cc92ecb9dcf9d83c3
claims:
  - says: Removing a source disables its row and stamps it rather than deleting it, so adding it back is the same row, and it touches no row of any other table.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/library/sources.rs
  - says: The removal asks once, says every activity and figure it brought stays and still counts in sections, records and the heatmap, and then lists what stops, what is hidden, what is refused and how its activities are held.
    proof: src/features/settings/lib/sourceRemoval.ts#removalLines
  - says: The things that can stop are planned workouts, search, uploads, alerts, how you felt, and weather and other activity figures.
    proof: src/features/settings/lib/sourceRemoval.ts#stoppedWords
  - says: Recordings waiting to upload are refused when intervals.icu is removed.
    proof: src/features/settings/lib/sourceRemoval.ts
  - says: Removing the Garmin source deletes the Garmin key from the phone, and removing the intervals.icu OAuth source also ends Veloq's access at intervals.icu.
    proof: src/features/settings/lib/sourceRemoval.ts#withRemovalEffects
  - says: A removed source stays in the list with its activities kept, and adding it back goes through the add sheet.
    proof: src/i18n/locales/en-GB.json#removedKeeps
---

Tu peux retirer une source à tout moment, une par une. La bibliothèque est sur ton téléphone, donc le retrait change ce que la bibliothèque continue de recevoir, pas ce qu'elle contient déjà.

## Ce qui reste

Chaque activité et chaque chiffre que la source a apportés reste et compte toujours dans tes sections, tes records et ta carte de chaleur. Retirer intervals.icu n'enlève pas tes activités du téléphone, et retirer Garmin n'enlève pas tes activités Garmin.

## Ce que dit la confirmation

{{gallery source-detail intervals}}

La page de la source a une ligne, **{{label sources.remove}}**, qui la retire. Elle demande une fois et liste, pour cette source :

- ce qui s'arrête : les séances planifiées, la recherche, les envois, les alertes, ton ressenti, et la météo et autres chiffres d'activité, là où ils ne viennent que de cette source
- les séances planifiées à partir d'aujourd'hui, plus dessinées jusqu'à ce que tu rajoutes intervals.icu. Les jours passés gardent ce qui était planifié, et les événements reçus restent stockés sur le téléphone
- les enregistrements en attente d'envoi, qui sont refusés
- combien d'activités une autre source détient aussi, et combien ne sont dans aucune autre et restent sur le téléphone
- garder le plan à jour, qui s'arrête. Tes propres entrées restent, et les événements déjà envoyés aussi. Rien n'est retiré sur intervals.icu
- les détails de profil et les seuils qu'elle fournissait, les seules choses supprimées

Retirer Garmin supprime aussi la clé du téléphone. La clé continue de fonctionner chez Garmin jusqu'à ce que tu la supprimes là-bas. Retirer une connexion OAuth intervals.icu met aussi fin à l'accès de Veloq chez intervals.icu, ce qui déconnecte les autres téléphones qui utilisent le compte. Si intervals.icu est injoignable pour y mettre fin, Veloq le dit et tu peux retirer l'accès dans les réglages d'intervals.icu.

## La rajouter

Une source retirée reste dans la liste, marquée comme retirée, avec ses activités conservées. La choisir ouvre la feuille d'ajout, et la rajouter réutilise la même ligne. Garmin demande une nouvelle clé.

## Magasins de santé

Retirer Health Connect ou Apple Health garde ses séances. Supprimer une séance dans l'app de santé, en revanche, la retire de Veloq, sauf si tu y as ajouté quelque chose.

Une montre sur un câble n'est pas une source qu'on ajoute ou qu'on retire. Désactive **{{label experimental.usbWatch.title}}** dans la page des fonctions expérimentales pour l'arrêter, et ce qu'elle a apporté reste, comme pour n'importe quel fichier. Voir [Une montre Garmin sur un câble](../garmin-watch-cable/).

Pour ce que chaque source te donne, voir [intervals.icu](../intervals-icu/), [Garmin](../garmin/), [fichiers](../files-and-whole-exports/), [Apple Health](../apple-health/) et [Health Connect](../health-connect/).
