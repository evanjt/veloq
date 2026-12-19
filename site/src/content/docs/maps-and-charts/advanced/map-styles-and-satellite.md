---
title: Map styles and satellite coverage
description: What Light, Dark, Satellite and Smart each draw, and why imagery is sharp in some countries and not others.
sidebar:
  order: 2
claims:
  - says: The map styles are light, dark and satellite, and the choice may also be Smart; each activity type can override the default.
    proof: src/features/maps/components/mapStyles.ts#MapStyleChoice
  - says: Smart draws imagery only when the phone is online and a regional survey covers the ground, and draws the fallback map everywhere else.
    proof: src/features/maps/lib/drawnMapStyle.ts#drawnMapStyle
  - says: The fallback is the theme's own map unless Light or Dark is chosen, and it is offered only while some choice is Smart.
    proof: src/features/settings/components/MapsSection.tsx#MapsSection
  - says: Satellite imagery is never kept on the phone, so a Satellite choice offline draws the theme's map.
    proof: src/features/maps/lib/drawnMapStyle.ts#drawnMapStyle
  - says: Imagery is asked of regional providers first, each answering only the tiles inside its own boxes and zoom range, and a global layer with no box answers everywhere.
    proof: modules/veloqrs/rust/veloqrs/src/basemap/composite.rs#candidates
  - says: Imagery counts as sharp where any regional provider's box shares ground with the map, and the global layer does not count.
    proof: modules/veloqrs/rust/veloqrs/src/basemap/composite.rs#imagery_sharp
  - says: The global layer loses detail past tile zoom 14.
    proof: modules/veloqrs/rust/veloqrs/src/basemap/composite.rs#SATELLITE_COMPOSITE
  - says: A provider that answers a tile with a known blank picture where it has no imagery is treated as having no tile, and the next provider is asked.
    proof: modules/veloqrs/rust/veloqrs/src/basemap/composite.rs#BlankTile
  - says: A global map settles Smart once, from the ground it first opens on, and does not change style as you pan.
    proof: src/features/maps/hooks/useOpenImagerySharp.ts#useOpenImagerySharp
  - says: The regional providers are national or state aerial surveys, such as swisstopo, IGN, NAIP, and the German Länder, and the global layer is Sentinel-2 cloudless.
    proof: src/features/maps/styles/satelliteSources.ts#SATELLITE_SOURCES
  - says: Each source's credit is shown on the map and in full on the licences screen.
    proof: src/features/maps/lib/mapSourceCredits.ts#MAP_SOURCE_CREDITS
---

Under {{label navigation.settings}}, {{label settings.maps}}, **{{label settings.defaultStyle}}** picks what a map draws: the light map, the dark map, satellite imagery, or **{{label settings.smartSatellite}}**. **{{label settings.customiseByActivity}}** lets one activity type use a different style or a different 3D setting from the rest.

{{walk settings-maps}}

## What each style draws

Light and Dark are the vector map: roads, water and labels drawn on the phone from tiles. {{label settings.satellite}} is aerial photography. **{{label settings.smartSatellite}}** is both: imagery where it is sharp, the vector map where it is not.

## Why imagery is sharp somewhere

No single provider has sharp photography of the whole world. Veloq asks several.

- **Regional providers** are national or state aerial surveys, such as swisstopo for Switzerland, IGN for France, NAIP for the United States, and the surveys of several German states and other countries. Each one answers only for ground inside its own boxes and zooms, and the app lists them in an order that says which draws on top where two overlap.
- **The global layer** is Sentinel-2 cloudless imagery. It answers everywhere, and loses detail past tile zoom 14, so close up it is a blur.

A tile is asked of whichever regional provider holds that ground. A provider's area is a rectangle over a country that is not a rectangle, so near a border it may answer with a picture it keeps for "no imagery here". Veloq knows those pictures, treats one as no tile, and asks the next provider.

## What Smart does

{{diagram map-picks-satellite}}

Smart is "imagery only when it is sharp". Imagery is drawn when the phone is online and a regional provider covers the ground the map shows. Elsewhere the fallback map is drawn, and the **{{label settings.smartFallback}}** setting says which one: **{{label settings.smartFallbackTheme}}** follows the app's light or dark theme, or you can fix it to {{label settings.light}} or {{label settings.dark}}. That setting only appears while some choice is Smart.

Sharpness is asked of the ground the map shows. An activity's map asks about its route. The map of everything asks once, about the ground it first opens on, and keeps its answer, so the style does not change under your fingers as you pan.

## Satellite offline

Imagery is never kept on the phone. Offline there is nothing to draw, so a map set to Satellite draws the theme's vector map instead. Your choice is untouched, and the imagery returns when the connection does. The vector map is kept, which is why it is the one that stands in; see [Offline maps](../offline-maps/).

## Credits

Every source asks to be credited. The map shows a short credit for the source it is drawing, and the licences screen has each full credit and licence.
