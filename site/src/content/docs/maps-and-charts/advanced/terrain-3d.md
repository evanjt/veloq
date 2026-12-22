---
title: 3D terrain
description: When a map opens in 3D, how the camera is chosen, and what happens when the height tiles are missing.
sidebar:
  order: 3
claims:
  - says: The 3D terrain setting is Off, Smart or Always, and an activity type can override it.
    proof: src/features/settings/components/MapsSection.tsx#TERRAIN_MODES
  - says: Smart opens a route in 3D only when its highest and lowest points are at least the minimum relief apart and that height is at least the stated proportion of the route's extent.
    proof: src/features/maps/lib/cameraAngle.ts#SMART_3D_RELIEF_PARTS
  - says: The camera turns to face the high ground, found from how height changes across the route.
    proof: src/features/maps/lib/cameraAngle.ts
  - says: The tilt has three values chosen by the route's relief, and the more relief, the less the camera is tilted.
    proof: src/features/maps/lib/cameraAngle.ts
  - says: Terrain is drawn from height tiles with 1.5 times vertical exaggeration, under a hillshade placed beneath the roads.
    proof: src/features/maps/components/mapStyles.ts#TERRAIN_3D_CONFIG
  - says: Height tiles are kept in the same tile store as the map, and are fetched in the background around the ground your activities cover.
    proof: modules/veloqrs/rust/veloqrs/src/basemap/preseed.rs#seed_terrain_background
  - says: Background height fetching spends at most two fifths of the tile store.
    proof: modules/veloqrs/rust/veloqrs/src/basemap/preseed.rs#seed_terrain_background
  - says: A page that drew without height tiles leaves 3D and shows a notice.
    proof: src/features/maps/hooks/useTerrainFallback.tsx#useTerrainFallback
---

3D terrain tilts a map and draws the ground's height. It is set under {{label navigation.settings}}, {{label settings.maps}}, as **{{label settings.terrain3D}}**: **{{label settings.terrain3DOff}}**, **{{label settings.terrain3DSmart}}** or **{{label settings.terrain3DAlways}}**, and an activity type can have its own under **{{label settings.customiseByActivity}}**.

{{walk settings-maps}}

{{diagram map-opens-in-3d}}

## Smart

Smart is for hills, so it looks at the route first. It opens in 3D only when the route's highest and lowest points are at least {{fact maps.smartReliefMetres}} m apart and that height is at least one part in {{fact maps.smartReliefParts}} of the route's extent, and the app says so beside the setting: {{label settings.terrain3DSmartHint}} Feed cards and activity maps both follow it.

**{{label settings.terrain3DAlways}}** skips that test.

## The camera

When Smart opens a route in 3D the camera turns to look toward the high ground, which it finds from how height changes across the route, and picks one of three tilts by how much relief there is. The more relief there is, the less the camera is tilted. A camera you have moved yourself, or one already shown, is left alone.

## The terrain itself

The height comes from elevation tiles. The terrain is drawn with the height stretched by a factor of 1.5, so hills read as hills at a tilt, with a hillshade under the roads so the roads stay on top.

The height tiles live in the same tile store as the map tiles. After a sync that stores tracks, the app fetches them in the background for the ground around where you ride, and spends no more than two fifths of the store on it. So terrain for your own roads works offline once it has been fetched. It does not fetch while 3D terrain is off for every activity type, or while **{{label settings.tileCacheKeepAreas}}** is off; see [Offline maps](../offline-maps/).

## When the height tiles are missing

A map that cannot get height tiles for where it is looking would be a flat map under a 3D view. So it leaves 3D and tells you: "{{label maps.threeDUnavailable}}"
