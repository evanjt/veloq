---
title: Cartes hors ligne
description: Ce que le téléphone garde pour qu'une carte se dessine sans connexion, combien il peut en garder, et ce qu'il fait quand une tuile manque.
sidebar:
  order: 4
translatedFrom: a75667e8a9a4b91f948628acf2616242d38b4538
claims:
  - says: Every map tile goes through one tile store on the phone, which can size it, evict from it and pre-seed it.
    proof: modules/veloqrs/rust/veloqrs/src/basemap/mod.rs
  - says: The store holds ordinary tiles as they are browsed and a pinned base fetched around where your activities are, and a full store drops the least recently read ordinary tiles first.
    proof: modules/veloqrs/rust/veloqrs/src/basemap/store.rs#put_inner
  - says: The pinned base is the low zooms around the bounds of your own activities, fetched after a sync stores a track, and costs at most the ground budget.
    proof: modules/veloqrs/rust/veloqrs/src/basemap/preseed.rs#GROUND_BUDGET_BYTES
  - says: The switch that keeps the base is on until turned off, and with it off, or with 3D terrain off for every activity type, a sync fetches no ground or height tiles.
    proof: modules/veloqrs/rust/veloqrs/src/basemap/preseed.rs#allowed_passes
  - says: The two lowest zooms of the world are carried inside the app, outside the store, its limit and its eviction.
    proof: modules/veloqrs/rust/veloqrs/src/basemap/bundled.rs
  - says: The tile limit has a short list of choices and an installed value off the list is moved to the nearest choice at or below it.
    proof: src/features/maps/lib/tileCacheBudget.ts#clampTileCacheBudgetMb
  - says: A tile host that answered 404 for a tile is not asked again for that tile or any under it, and a timeout or a server error is asked again.
    proof: modules/veloqrs/rust/veloqrs/src/basemap/notfound.rs
  - says: Satellite imagery and the 3D height tiles are not kept in caches of their own; offline the map falls back to the vector basemap.
    proof: src/features/maps/lib/tileCacheBudget.ts#LEGACY_SATELLITE_CACHE
  - says: Heatmap tiles are drawn from your tracks and kept apart from the map tile store.
    proof: src/features/maps/lib/heatmapTiles.ts
---

Veloq dessine ses cartes à partir de tuiles. Une tuile est un petit carré de carte, récupéré auprès d'un hôte de tuiles. Cette page dit quelles tuiles le téléphone garde et ce qu'il fait sans connexion.

## Ce qui est gardé

Toutes les tuiles de carte passent par un seul magasin sur le téléphone, de deux sortes.

- **Les tuiles que tu as regardées.** Fais défiler la carte quelque part et ses tuiles sont gardées pour la prochaine fois.
- **Un fond autour de tes propres activités.** Après qu'une synchronisation a enregistré une trace, l'appli récupère les zooms bas autour des endroits où tes activités sont passées, et les épingle. Une tuile épinglée est la dernière à partir. Un téléphone qui se synchronise puis perd sa connexion a donc encore une carte du terrain où tu as roulé, et un défilement égaré ailleurs est abandonné bien avant.

Le fond est plafonné à {{fact maps.groundSeedMb}} Mo. Les deux zooms les plus bas du monde ne sont pas du tout dans le magasin : ils sont embarqués dans l'appli, si bien que le monde dessine toujours ses côtes à la plus grande échelle. Ils ne comptent pas dans la limite et ne sont jamais évincés.

{{diagram map-tile-answered}}

## La limite

**{{label settings.tileCacheLimit}}** est le maximum que le magasin peut contenir. Les choix sont {{fact maps.tileBudgetChoicesMb}} Mo, et le défaut est {{fact maps.tileBudgetDefaultMb}} Mo. Quand le magasin est plein, les tuiles lues il y a le plus longtemps partent d'abord et le fond épinglé part en dernier. Un téléphone qui porte un chiffre que la liste n'offre plus est ramené au plus grand choix qui lui est inférieur ou égal, et un téléphone qui contient un chiffre qui n'a jamais été une limite prend le défaut. La ligne montre la part de la limite utilisée.

**{{label settings.tileCacheKeepAreas}}**, sous la limite, décide si une synchronisation récupère ou non le fond. Il est activé par défaut. Le désactiver arrête les nouvelles récupérations de tuiles de terrain et de relief. Les tuiles déjà gardées restent jusqu'à ce que la limite les évince. Les tuiles de relief attendent aussi tant que le terrain 3D est désactivé pour tous les types d'activité.

## Ce qui n'est pas gardé

L'imagerie satellite n'est pas gardée, donc elle n'est pas là hors ligne, et ni l'imagerie ni les tuiles de relief 3D n'ont de cache à elles. Hors ligne, une carte réglée sur Satellite dessine la carte vectorielle, que le magasin garde bien : voir [Styles de carte et couverture satellite](../map-styles-and-satellite/). Les tuiles de relief 3D sont récupérées en arrière-plan autour de tes propres routes dans le même magasin : voir [Terrain 3D](../terrain-3d/).

La carte de chaleur est à part. Elle est dessinée sur le téléphone à partir de tes traces, n'a besoin d'aucune connexion, et a son propre stockage et son propre interrupteur : voir [La carte de chaleur](../the-heatmap/).

## Quand une tuile est introuvable

Un hôte de tuiles détient l'imagerie d'un pays, et un pays n'est pas un rectangle, donc une carte près d'une frontière peut demander un terrain que l'hôte n'a pas. L'hôte répond qu'il n'a pas cette tuile. Veloq retient cette réponse pour cette tuile et pour chaque tuile en dessous, donc refaire défiler le même terrain ne redemande pas. Seule cette réponse est retenue : un délai dépassé ou une erreur du serveur, c'est un hôte qui a un mauvais moment, et la tuile est redemandée.
