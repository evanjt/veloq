---
title: The heatmap
description: How your tracks become heat, what hides an activity from it, and what it costs to keep.
sidebar:
  order: 1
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

The heatmap is every activity you have stored, laid over one map, brighter where you have been more often. It is drawn on the phone from your own tracks and goes nowhere.

{{diagram activity-on-heatmap}}

## How the heat is drawn

A background pass draws the heatmap as map tiles. It starts by itself whenever a track is stored, changed or removed, so you never ask for it. Each line you rode is laid into the tiles, and where lines overlap the heat adds up.

A pixel's heat is then sorted into one of five steps, from the fewest passes to the most. The steps are cut at 0.15, 0.35, 0.6 and 0.85 of full heat, and a value that lands exactly on a cut belongs to the step below it. How many passes it takes to reach full heat depends on the zoom: zoomed in, fewer lines land on a pixel, so it saturates sooner.

The tiles are drawn once. Each base map is given them in its own colours, so the heatmap reads on the light map, the dark map and over satellite imagery, and over satellite imagery the heat also gets a one-pixel halo. The pass draws the zooms the whole library needs. The deepest tiles are most of the tree, so they are drawn when the map asks for one rather than for everything in advance.

## Hiding an activity

An activity you do not want on the heatmap, such as a commute from your front door, can be hidden. The activity's overflow menu has **{{label activityDetail.hideFromHeatmap}}** and **{{label activityDetail.showOnHeatmap}}**. Hiding leaves the activity in your feed, your statistics and your sections. Only the heatmap leaves it out, and the next pass redraws the tiles without it.

Every hidden activity is listed under **{{label settings.heatmapHiddenTitle}}** in the Maps settings, with **{{label settings.heatmapHiddenShow}}** beside it, so a choice can be undone without opening the activity.

## The switch and its cost

The **{{label settings.heatmapGeneration}}** row in the Maps settings turns the heatmap on or off. While it is on, the row says how much storage the tiles use. Turning it off stops any drawing that is in progress and deletes the tiles to free the space; turning it on starts the pass again.

{{walk settings-maps}}

## Reading it on the map

The map's layers menu, **{{label maps.layerHeatmap}}**, shows or hides the heatmap on a map. Tapping a point on the heatmap opens a sheet of the activities, routes and sections that pass under it.
