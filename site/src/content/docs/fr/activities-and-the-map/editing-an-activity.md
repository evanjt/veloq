---
title: Modifier une activité
description: Changer le nom, le sport et l'effort, ajouter des étiquettes, exporter, la masquer de la carte de chaleur, et ce qui reste sur ton téléphone.
sidebar:
  order: 6
translatedFrom: f172cea0b198402b0cb215bc0fb1505812fb0bcc
claims:
  - says: Edit details changes the name, sport, description and effort, and the changes stay on the phone and are never sent to the source.
    proof: src/features/activity/lib/activityEdit.ts
  - says: The edit sheet shows the day the activity was last edited, and lists each edit with what it was and who made it.
    proof: src/features/activity/screens/ActivityEditSheet.tsx
  - says: A name takes up to 200 characters and a description up to 10,000.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/activity/edits.rs
  - says: A label takes up to 40 characters, an activity carries up to 20, and case does not matter.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/activity/labels.rs
  - says: GPX needs a track, FIT needs a track, recorded samples or strength sets, and JSON and CSV need strength sets.
    proof: src/features/activity/lib/activityExportAvailability.ts
  - says: Hiding an activity from the heatmap leaves it in lists, totals and sections.
    proof: src/features/activity/components/ActivityOverflowMenu.tsx
  - says: There is no way to delete a single activity on the phone outside Debug mode.
    proof: src/features/activity/components/ActivityOverflowMenu.tsx
---

Tout part du menu **More options** de l'activité. On y trouve modifier, étiquettes, exporter, créer une section, masquer de la carte de chaleur, et un lien vers l'activité sur intervals.icu quand intervals.icu l'a nommée.

{{walk activity-more-options}}

## Edit details

Change le nom, le sport, la description et l'effort, de 1 à 10. Un nom peut aller jusqu'à 200 caractères et une description jusqu'à 10 000.

Tes changements restent sur ce téléphone. Ils survivent à une synchronisation, et ne sont jamais renvoyés à la source. Un champ que tu laisses identique à la source continue de suivre la source, si bien qu'un renommage sur intervals.icu atteint quand même une activité dont tu n'as pas touché le nom. **Restore original** annule ta modification.

La feuille montre le jour de ta dernière modification de l'activité. Un sport fixé par une série de musculation appariée est marqué **set by pairing**, pour que tu voies que ce n'était pas ton choix. Sous le formulaire, **Changes** liste chaque modification avec ce qu'elle était et qui l'a faite : toi, un ordinateur lié ou un appariement.

{{walk activity-edit}}

## Étiquettes

Saisis une étiquette ou choisis-en une que la bibliothèque a déjà. Elles sont à toi, elles vivent sur ce téléphone, et elles apparaissent comme pastilles dans les filtres du fil. Une étiquette fait jusqu'à 40 caractères, une activité en porte jusqu'à 20, et les majuscules n'ont pas d'importance. Les tags d'intervals.icu ne sont pas lus comme étiquettes.

{{walk activity-labels}}

Renommer ou retirer une étiquette dans toute la bibliothèque n'est possible que depuis Veloq Connect, la page à laquelle on accède depuis un ordinateur. Voir [Connect](../../connect/).

## Exporter

Une activité peut être enregistrée en :

| Format | Demande |
|---|---|
| GPX | un tracé |
| FIT | un tracé, des échantillons enregistrés, ou des séries de musculation |
| JSON, CSV | des séries de musculation |

Un format que l'activité ne peut pas produire est grisé, avec la raison à côté.

{{walk activity-export}}

## Créer une section

**Create section** place l'activité sur la carte : touche là où la section commence, touche là où elle finit, et enregistre. Voir [itinéraires et sections](../../routes-and-sections/).

## Masquer de la carte de chaleur

Masque une activité de la carte de chaleur et elle reste dans tes listes, tes totaux et tes sections. Elle est seulement laissée hors de la lueur. Réglages, puis Maps, liste ce que tu as masqué, chacune avec un bouton pour la réafficher.

{{walk settings-maps}}

## Supprimer

Il n'y a pas de suppression pour une seule activité dans l'appli, ni via un ordinateur lié. Ce qui existe, c'est masquer une activité de la carte de chaleur, l'écarter d'un itinéraire, et supprimer toute la bibliothèque. Voir [suppression](../../backup-and-privacy/deleting/).
