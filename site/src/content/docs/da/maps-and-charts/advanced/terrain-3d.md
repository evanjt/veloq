---
title: 3D-terræn
description: Hvornår et kort åbner i 3D, hvordan kameraet vælges, og hvad der sker, når højdefliserne mangler.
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

3D-terræn vipper et kort og tegner jordens højde. Det indstilles under {{label navigation.settings}}, {{label settings.maps}} som **{{label settings.terrain3D}}**: **{{label settings.terrain3DOff}}**, **{{label settings.terrain3DSmart}}** eller **{{label settings.terrain3DAlways}}**, og en aktivitetstype kan have sit eget under **{{label settings.customiseByActivity}}**.

{{walk settings-maps}}

{{diagram map-opens-in-3d}}

## Smart

Smart er til bakker, så den ser først på ruten. Den åbner kun i 3D, når rutens højeste og laveste punkt ligger mindst {{fact maps.smartReliefMetres}} m fra hinanden, og den højde er mindst én del af {{fact maps.smartReliefParts}} af rutens udstrækning. Appen siger det ved siden af indstillingen: {{label settings.terrain3DSmartHint}} Både feedkort og aktivitetskort følger den.

**{{label settings.terrain3DAlways}}** springer den prøve over.

## Kameraet

Når Smart åbner en rute i 3D, drejer kameraet, så det kigger mod det høje terræn, som det finder ud fra, hvordan højden ændrer sig hen over ruten, og vælger én af tre vinkler efter, hvor meget relief der er. Jo mere relief, desto mindre er kameraet vippet. Et kamera, du selv har flyttet, eller et, der allerede er vist, lader den være.

## Selve terrænet

Højden kommer fra højdefliser. Terrænet tegnes med højden strakt med en faktor 1,5, så bakker ser ud som bakker i en vinkel, med en skyggerelief under vejene, så vejene bliver øverst.

Højdefliserne ligger i det samme flisalager som kortfliserne. Efter en synkronisering, der gemmer spor, henter appen dem i baggrunden for området omkring dine ture og bruger højst to femtedele af lageret på det. Så terræn for dine egne veje virker uden forbindelse, når det først er hentet. Den henter ikke, mens 3D-terræn er slået fra for alle aktivitetstyper, eller mens **{{label settings.tileCacheKeepAreas}}** er slået fra. Se [Offlinekort](../offline-maps/).

## Når højdefliserne mangler

Et kort, der ikke kan få højdefliser for det sted, det kigger på, ville være et fladt kort under en 3D-visning. Så det forlader 3D og fortæller dig det: "{{label maps.threeDUnavailable}}"
