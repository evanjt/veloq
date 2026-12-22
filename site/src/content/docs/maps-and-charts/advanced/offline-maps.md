---
title: Offline maps
description: What the phone keeps so a map still draws without a connection, how much it may keep, and what it does when a tile is not there.
sidebar:
  order: 4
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

Veloq draws its maps from tiles. A tile is a small square of map, fetched from a tile host. This page says which tiles the phone keeps and what it does without a connection.

## What is kept

All map tiles go through one store on the phone, in two kinds.

- **Tiles you have looked at.** Pan over somewhere and its tiles are kept for next time.
- **A base around your own activities.** After a sync stores a track, the app fetches the low zooms around where your activities have been, and pins them. A pinned tile is the last to go. So a phone that syncs and then loses its connection still has a map of the ground it has ridden, and a stray pan somewhere else is dropped long before it is.

The base is capped at {{fact maps.groundSeedMb}} MB. The two lowest zooms of the world are not in the store at all: they are carried inside the app, so the world still draws coastlines at its widest. They are not counted against the limit and are never evicted.

{{diagram map-tile-answered}}

## The limit

**{{label settings.tileCacheLimit}}** is the most the store may hold. The choices are {{fact maps.tileBudgetChoicesMb}} MB, and the default is {{fact maps.tileBudgetDefaultMb}} MB. When the store is full, the tiles read longest ago go first and the pinned base goes last. A phone that carries a figure the list no longer offers is moved to the largest choice at or below it, and one holding a figure that was never a limit takes the default. The row shows how much of the limit is used.

**{{label settings.tileCacheKeepAreas}}**, under the limit, decides whether a sync fetches the base at all. It is on by default. Turning it off stops new fetches of ground and height tiles. Tiles already kept stay until the limit evicts them. The height tiles also wait while 3D terrain is off for every activity type.

## What is not kept

Satellite imagery is not kept, so it is not there offline, and neither the imagery nor the 3D height tiles has a cache of its own. Offline, a map set to Satellite draws the vector map, which the store does keep; see [Map styles and satellite coverage](../map-styles-and-satellite/). The 3D height tiles are fetched in the background around your own roads into the same store; see [3D terrain](../terrain-3d/).

The heatmap is separate. It is drawn on the phone from your tracks, needs no connection, and has its own storage and its own switch; see [The heatmap](../the-heatmap/).

## When a tile cannot be had

A tile host holds imagery for a country, and a country is not a rectangle, so a map near a border may ask for ground the host has none for. The host answers that it has no such tile. Veloq remembers that answer for that tile and for every tile under it, so panning back over the same ground does not ask again. Only that answer is remembered: a timeout or a server error is a host having a bad minute, and the tile is asked for again.
