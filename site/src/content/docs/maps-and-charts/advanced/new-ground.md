---
title: New ground
description: What the new-ground figure on an activity counts, why it is tiles and not distance, and when it changes.
sidebar:
  order: 6
claims:
  - says: An activity's ground is the set of map tiles at one fixed zoom that its track touches, including the tiles a segment crosses.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/new_ground.rs
  - says: New ground is the share of those tiles that no earlier activity touched, with activities taken in the order they started.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/new_ground.rs#Covered
  - says: An activity with a stored track that cannot be read, or holds no valid point, has no fraction and adds nothing to the ground later activities are compared against.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/new_ground.rs#Novelty
  - says: The figures are rewritten whole, since an activity's value depends on every activity before it, and removing an activity clears and recomputes them.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/new_ground.rs
  - says: The activity's stats card shows the share, the tiles touched and the tiles not touched before, with the share rounded down to a whole number.
    proof: src/features/activity/components/stats/useActivityStats.ts
---

An activity can say how much of its ground was new: the share of where you went that no earlier activity had been.

{{diagram new-ground-measured}}

## Tiles, not roads

The ground is not measured in metres of new road. The map is cut into a fixed grid of tiles at zoom {{fact maps.newGroundZoom}}, and an activity's ground is the set of tiles its track touches, including tiles the line only crosses. New ground is the share of those tiles that no earlier activity touched.

The app says as much beside the figure: "{{label activity.explanations.newGround}}"

Because the grid is fixed, where a tile boundary falls decides whether two nearby roads share a tile. Two parallel streets can fall in one tile, and so the second does not count as new; one street can straddle a boundary and touch two. The figure is a measure of coverage against the grid, which is what it says it is.

## Order matters

Activities are taken in the order they started. The first activity is entirely new, and each later activity is measured against everything before it. So an activity's figure depends on the whole of your earlier library, not on the activity alone, and the figures are worked out again, as a whole, whenever the library changes.

Removing an activity clears them and starts again, since ground that only that activity covered is new to the ones after it.

## What the card shows

The activity's stats show **{{label activity.stats.newGround}}** as a percentage, rounded down, with **{{label activity.stats.newGroundTiles}}** and **{{label activity.stats.newGroundNewTiles}}** beneath it.

{{walk activity-new-ground}}

An activity with no stored track has no figure. One whose track cannot be read, or holds no valid point, has none either, and adds nothing to the ground later activities are compared against.
