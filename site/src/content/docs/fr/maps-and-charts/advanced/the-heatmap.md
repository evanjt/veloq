---
title: La carte de chaleur
description: Comment tes traces deviennent de la chaleur, ce qui cache une activité de la carte, et ce que coûte sa conservation.
sidebar:
  order: 1
translatedFrom: c25a1f3341f6f4b2b6bfa9adbbb54398188d0e02
claims:
  - says: The heatmap is drawn on the phone from stored GPS tracks, by a background pass that starts whenever a track is stored, changed or removed.
    proof: src/features/maps/lib/heatmapTiles.ts
  - says: A tile's heat is one of five steps, and the step edges on the normalised intensity are 0.15, 0.35, 0.6 and 0.85, with a value on an edge in the step below it.
    proof: modules/veloqrs/rust/veloqrs/src/heatmap/raster.rs#STEP_EDGES
  - says: Deeper zooms lay fewer passes over a pixel, so they reach full heat sooner.
    proof: modules/veloqrs/rust/veloqrs/src/heatmap/raster.rs#exposure_for_zoom
  - says: The tile set is drawn once and each base map gets it in its own colours, light, dark or satellite, and the satellite base also gets a one-pixel halo around heat.
    proof: modules/veloqrs/rust/veloqrs/src/heatmap/raster.rs#HeatmapBase
  - says: The pass draws every zoom the whole library needs up to a limit, and deeper tiles are drawn when the map asks for one.
    proof: modules/veloqrs/rust/veloqrs/src/heatmap/raster.rs#HeatmapConfig
  - says: A hidden activity is left out of the pass, and stays in every list, statistic and section.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/tiles/mod.rs#heatmap_hidden
  - says: The Settings list of hidden activities shows each one with a Show action.
    proof: src/features/settings/components/HeatmapHiddenList.tsx#HeatmapHiddenList
  - says: An activity's overflow menu hides it from the heatmap or shows it again.
    proof: src/features/activity/components/ActivityOverflowMenu.tsx
  - says: Turning the heatmap off stops the work in progress and deletes the tiles, and turning it on starts it again; the switch shows what the tiles use.
    proof: src/features/settings/components/HeatmapRow.tsx#HeatmapRow
  - says: A tap on the heatmap lists the activities, routes and sections that pass under that point.
    proof: src/features/maps/lib/underPointSheet.ts
---

La carte de chaleur, c'est toutes les activités que tu as enregistrées posées sur une seule carte, plus vive là où tu es passé plus souvent. Elle est dessinée sur le téléphone à partir de tes propres traces et ne va nulle part.

{{diagram activity-on-heatmap}}

## Comment la chaleur est dessinée

Un passage en arrière-plan dessine la carte de chaleur sous forme de tuiles de carte. Il démarre tout seul chaque fois qu'une trace est enregistrée, modifiée ou supprimée, donc tu ne le demandes jamais. Chaque ligne que tu as parcourue est posée dans les tuiles, et là où les lignes se chevauchent, la chaleur s'additionne.

La chaleur d'un pixel est ensuite rangée dans l'une de cinq étapes, du moins de passages au plus. Les étapes sont coupées à 0,15, 0,35, 0,6 et 0,85 de la pleine chaleur, et une valeur qui tombe exactement sur une coupure appartient à l'étape en dessous. Le nombre de passages qu'il faut pour atteindre la pleine chaleur dépend du zoom : de plus près, moins de lignes tombent sur un pixel, donc il sature plus vite.

Les tuiles sont dessinées une seule fois. Chaque fond de carte les reçoit dans ses propres couleurs, si bien que la carte de chaleur se lit sur la carte claire, sur la carte sombre et sur l'imagerie satellite, et sur l'imagerie satellite la chaleur reçoit aussi un halo d'un pixel. Le passage dessine les zooms dont toute la bibliothèque a besoin. Les tuiles les plus profondes forment l'essentiel de l'arbre, donc elles sont dessinées quand la carte en demande une plutôt que toutes d'avance.

## Cacher une activité

Une activité que tu ne veux pas sur la carte de chaleur, comme un trajet au départ de ta porte, peut être cachée. Le menu de débordement de l'activité a **{{label activityDetail.hideFromHeatmap}}** et **{{label activityDetail.showOnHeatmap}}**. Cacher laisse l'activité dans ton fil, tes statistiques et tes sections. Seule la carte de chaleur l'omet, et le passage suivant redessine les tuiles sans elle.

Chaque activité cachée est listée sous **{{label settings.heatmapHiddenTitle}}** dans les réglages des cartes, avec **{{label settings.heatmapHiddenShow}}** à côté, pour qu'un choix se défasse sans ouvrir l'activité.

## L'interrupteur et son coût

La ligne **{{label settings.heatmapGeneration}}** dans les réglages des cartes active ou désactive la carte de chaleur. Tant qu'elle est activée, la ligne dit combien de stockage les tuiles utilisent. La désactiver arrête tout dessin en cours et supprime les tuiles pour libérer l'espace. L'activer relance le passage.

{{walk settings-maps}}

## La lire sur la carte

Le menu des calques de la carte, **{{label maps.layerHeatmap}}**, affiche ou masque la carte de chaleur sur une carte. Toucher un point de la carte de chaleur ouvre une feuille des activités, itinéraires et sections qui passent dessous.
