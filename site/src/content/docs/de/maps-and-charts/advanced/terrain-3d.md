---
title: 3D-Gelände
description: Wann sich eine Karte in 3D öffnet, wie die Kamera gewählt wird und was passiert, wenn die Höhenkacheln fehlen.
sidebar:
  order: 3
translatedFrom: 75a98b27064140d53b29cae42f3ec843311f0692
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

3D-Gelände kippt eine Karte und zeichnet die Höhe des Bodens. Es wird unter {{label navigation.settings}}, {{label settings.maps}} als **{{label settings.terrain3D}}** eingestellt: **{{label settings.terrain3DOff}}**, **{{label settings.terrain3DSmart}}** oder **{{label settings.terrain3DAlways}}**, und eine Aktivitätsart kann unter **{{label settings.customiseByActivity}}** ihre eigene haben.

{{walk settings-maps}}

{{diagram map-opens-in-3d}}

## Smart

Smart ist für Hügel, deshalb schaut es sich zuerst die Route an. Es öffnet nur dann in 3D, wenn der höchste und der tiefste Punkt der Route mindestens {{fact maps.smartReliefMetres}} m auseinanderliegen und dieser Höhenunterschied mindestens ein Teil von {{fact maps.smartReliefParts}} der Ausdehnung der Route beträgt. Das sagt die App auch neben der Einstellung: {{label settings.terrain3DSmartHint}} Feed-Karten und Aktivitätskarten richten sich beide danach.

**{{label settings.terrain3DAlways}}** überspringt diesen Test.

## Die Kamera

Wenn Smart eine Route in 3D öffnet, dreht sich die Kamera zum hohen Gelände hin, das sie daran erkennt, wie sich die Höhe über die Route ändert, und wählt je nach Höhenunterschied eine von drei Neigungen. Je mehr Höhenunterschied, desto weniger ist die Kamera geneigt. Eine Kamera, die du selbst bewegt hast, oder eine, die schon angezeigt wird, bleibt in Ruhe.

## Das Gelände selbst

Die Höhe stammt aus Höhenkacheln. Das Gelände wird mit einer um den Faktor 1,5 überhöhten Höhe gezeichnet, damit Hügel in der Neigung auch wie Hügel wirken, mit einer Schummerung unter den Straßen, damit die Straßen oben bleiben.

Die Höhenkacheln liegen im selben Speicher wie die Kartenkacheln. Nach einer Synchronisierung, die Spuren speichert, holt die App sie im Hintergrund für das Gelände rund um deine Strecken und verbraucht dafür höchstens zwei Fünftel des Speichers. Gelände für deine eigenen Straßen funktioniert also offline, sobald es geholt wurde. Es wird nicht geholt, solange 3D-Gelände für jede Aktivitätsart aus ist oder **{{label settings.tileCacheKeepAreas}}** aus ist; siehe [Offline-Karten](../offline-maps/).

## Wenn die Höhenkacheln fehlen

Eine Karte, die für die Stelle, auf die sie schaut, keine Höhenkacheln bekommt, wäre eine flache Karte unter einer 3D-Ansicht. Deshalb verlässt sie 3D und sagt es dir: „{{label maps.threeDUnavailable}}“
