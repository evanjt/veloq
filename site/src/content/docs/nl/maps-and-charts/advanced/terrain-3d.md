---
title: 3D-terrein
description: "Wanneer een kaart in 3D opent, hoe de camera wordt gekozen en wat er gebeurt als de hoogtetegels ontbreken."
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

3D-terrein kantelt een kaart en tekent de hoogte van de grond. Je stelt het in onder {{label navigation.settings}}, {{label settings.maps}}, als **{{label settings.terrain3D}}**: **{{label settings.terrain3DOff}}**, **{{label settings.terrain3DSmart}}** of **{{label settings.terrain3DAlways}}**. Een activiteitstype kan een eigen keuze hebben onder **{{label settings.customiseByActivity}}**.

{{walk settings-maps}}

{{diagram map-opens-in-3d}}

## Slim

Slim is voor heuvels, dus het kijkt eerst naar de route. Het opent alleen in 3D als het hoogste en laagste punt van de route minstens {{fact maps.smartReliefMetres}} m uit elkaar liggen en dat hoogteverschil minstens één deel op {{fact maps.smartReliefParts}} van de uitgestrektheid van de route is. De app zegt dat naast de instelling: {{label settings.terrain3DSmartHint}} Feedkaarten en activiteitskaarten volgen het allebei.

**{{label settings.terrain3DAlways}}** slaat die test over.

## De camera

Als Slim een route in 3D opent, draait de camera naar de hoge grond. Dat vindt hij uit hoe de hoogte over de route verandert. Hij kiest een van drie kantelingen op basis van hoeveel hoogteverschil er is. Hoe meer hoogteverschil, hoe minder de camera kantelt. Een camera die je zelf hebt bewogen, of die al in beeld was, blijft met rust.

## Het terrein zelf

De hoogte komt uit hoogtetegels. Het terrein wordt getekend met de hoogte 1,5 keer uitgerekt, zodat heuvels bij een kanteling als heuvels lezen. Een reliëfschaduw ligt onder de wegen, zodat de wegen bovenaan blijven.

De hoogtetegels staan in dezelfde opslag als de kaarttegels. Na een sync die tracks opslaat, haalt de app ze op de achtergrond op voor de grond rond waar je rijdt, en gebruikt daar hooguit twee vijfde van de opslag voor. Terrein voor je eigen wegen werkt dus offline zodra het is opgehaald. Er wordt niets opgehaald als 3D-terrein voor elk activiteitstype uit staat, of als **{{label settings.tileCacheKeepAreas}}** uit staat. Zie [Offline kaarten](../offline-maps/).

## Als de hoogtetegels ontbreken

Een kaart die geen hoogtetegels krijgt voor waar hij kijkt, zou een platte kaart onder een 3D-beeld zijn. Hij verlaat dus 3D en zegt het je: "{{label maps.threeDUnavailable}}"
