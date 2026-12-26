---
title: Laisser ton domicile de côté
description: Comment garder le début et la fin de tes activités, là où tu habites, hors d'un tracé partagé.
sidebar:
  order: 6
translatedFrom: c2558ea2fa8434f3701bb0432ddbff2b3d3ccf13
claims:
  - says: With a home set and a radius, GPX and FIT files leave out every part of each track inside a displaced circle that holds the radius around home, and only the exported copy is shortened.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/export.rs#PrivacyTrim
  - says: A library export of GPX or FIT files is trimmed the same way as a single share.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/tests/library_export.rs#a_fit_export_is_trimmed_by_the_privacy_radius_as_a_single_share_is
  - says: The decrypted and encrypted library exports are complete copies that keep the home location.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/tests/library_export.rs#a_decrypted_export_keeps_every_record_and_the_original_whole_under_a_privacy_radius
  - says: No backup carries the home coordinates; a backup carries a marker that a home was chosen, and the restore asks for it again.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/record_backup.rs#home_as_marker
  - says: A home that was chosen and is not held trims around where each track starts and stops.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/export.rs#PrivacyTrim
  - says: With no radius chosen yet, each activity file leaves out its start and end.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/export/privacy.rs#UNANSWERED_RADIUS_M
---

Une activité qui part de ta porte montre ta porte. Si tu partages le tracé, ou publies le fichier, c'est là que tu habites.

## Le régler

Sous **{{label backup.sectionExport}}**, ouvre **{{label settings.exportPrivacyRowTitle}}**.

{{walk backup-export}}

Veloq regarde où la plupart de tes activités commencent. Si un endroit ressort, il te le propose, et **{{label settings.exportPrivacyConfirm}}** le retient comme domicile. Ou touche la carte pour placer ton domicile où il doit être. Choisis ensuite un rayon. Veloq te dit combien de tes activités cela raccourcit avant que tu t'y fies.

{{walk backup-export-home}}

Avec **{{label settings.exportPrivacyTitle}}** activé, les fichiers GPX et FIT omettent toute partie d'un tracé située dans un cercle autour du domicile, où que ce soit dans l'activité. Ce cercle n'est pas centré sur ta porte : il en est décalé d'un tiers à la moitié du rayon et élargi de la même quantité, si bien que le rayon que tu as choisi y est toujours contenu et que des fichiers partagés au fil du temps ne permettent pas de situer ton domicile. Le décalage est fixé par un secret gardé sur l'appareil et change quand tu déplaces ton domicile. La carte montre ce cercle, et le nombre d'activités raccourcies est calculé par rapport à lui, y compris les activités qui passent près de chez toi en cours de route. Seule la copie exportée est raccourcie. Rien ne change dans ta bibliothèque, et tes sections et tes temps sont mesurés sur les tracés complets.

## Laisser de côté le départ et l'arrivée sans domicile

La première fois que tu partages une activité, Veloq demande s'il faut laisser de côté le départ et l'arrivée. Si tu choisis cela, chaque fichier laisse de côté les 250 premiers et derniers mètres de la trace, et aucun domicile n'est défini. **{{label settings.exportPrivacyRowTitle}}** indique alors que le départ et l'arrivée sont laissés de côté, et **{{label settings.exportPrivacyTitle}}** est activé. Désactive-le pour partager des fichiers entiers, sans avoir besoin de domicile. Définir un domicile plus tard coupe autour de lui à la place. Si tu n'as pas encore choisi, chaque fichier d'activité laisse de côté son départ et son arrivée jusqu'à ce que tu le fasses, et la feuille le dit. <!-- figure: the 250 m radius, UNANSWERED_RADIUS_M in persistence/export.rs -->

## Ce que cela couvre

- Les fichiers GPX et FIT, que tu partages une activité ou en exportes beaucoup.
- Les mêmes fichiers produits depuis la page Connect, qui indique sur sa page Export si un raccourcissement est actif.

## Ce que cela ne couvre pas

- L'export chiffré et l'export déchiffré sont des copies entières. Ils gardent l'emplacement de ton domicile et tes tracés complets, parce qu'ils servent à déplacer ou à conserver ta bibliothèque, pas à la partager.
- Une sauvegarde. Elle ne contient jamais les coordonnées de ton domicile. Elle ne contient qu'une note disant que tu en as choisi un, et après une restauration Veloq te demande de le redéfinir.

## Quand une activité est trop courte pour être partagée

Si le raccourcissement laisse trop peu d'un tracé, Veloq indique qu'il ne reste rien à exporter au lieu d'écrire un fichier.
