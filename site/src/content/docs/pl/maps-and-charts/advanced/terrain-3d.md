---
title: "Teren 3D"
description: "Kiedy mapa otwiera się w 3D, jak wybierana jest kamera i co się dzieje, gdy brakuje kafelków wysokości."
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

Teren 3D przechyla mapę i rysuje wysokość terenu. Ustawia się go w {{label navigation.settings}}, {{label settings.maps}}, jako **{{label settings.terrain3D}}**: **{{label settings.terrain3DOff}}**, **{{label settings.terrain3DSmart}}** albo **{{label settings.terrain3DAlways}}**, a typ aktywności może mieć własne w **{{label settings.customiseByActivity}}**.

{{walk settings-maps}}

{{diagram map-opens-in-3d}}

## Smart

Smart jest od górek, więc najpierw patrzy na trasę. Otwiera w 3D tylko wtedy, gdy najwyższy i najniższy punkt trasy są od siebie oddalone co najmniej o {{fact maps.smartReliefMetres}} m, a ta różnica to co najmniej jedna część z {{fact maps.smartReliefParts}} rozciągłości trasy. Aplikacja mówi o tym obok ustawienia: {{label settings.terrain3DSmartHint}} Karty w feedzie i mapy aktywności idą za tym obie.

**{{label settings.terrain3DAlways}}** pomija ten test.

## Kamera

Gdy Smart otwiera trasę w 3D, kamera obraca się tak, by patrzeć w stronę wysokiego terenu, który znajduje z tego, jak zmienia się wysokość wzdłuż trasy, i wybiera jedno z trzech nachyleń według tego, ile jest przewyższenia. Im więcej przewyższenia, tym mniej kamera jest przechylona. Kamera, którą sam przesunąłeś, albo taka, która już została pokazana, zostaje w spokoju.

## Sam teren

Wysokość pochodzi z kafelków wysokościowych. Teren jest rysowany z wysokością rozciągniętą 1,5 raza, żeby pagórki wyglądały jak pagórki przy przechyleniu, z cieniowaniem stoków pod drogami, żeby drogi zostały na wierzchu.

Kafelki wysokości mieszkają w tym samym magazynie co kafelki mapy. Po synchronizacji, która zapisuje ślady, aplikacja pobiera je w tle dla terenu wokół miejsc, w których jeździsz, i wydaje na to nie więcej niż dwie piąte magazynu. Teren dla twoich własnych dróg działa więc offline, gdy już zostanie pobrany. Nie pobiera, gdy 3D terenu jest wyłączone dla każdego typu aktywności albo gdy **{{label settings.tileCacheKeepAreas}}** jest wyłączone. Zobacz [Mapy offline](../offline-maps/).

## Gdy brakuje kafelków wysokości

Mapa, która nie może dostać kafelków wysokości dla miejsca, na które patrzy, byłaby płaską mapą pod widokiem 3D. Wychodzi więc z 3D i mówi ci o tym: „{{label maps.threeDUnavailable}}”
