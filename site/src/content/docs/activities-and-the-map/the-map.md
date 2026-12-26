---
title: The map
description: Every activity on one map, its filters and layers, what a tap does, and what passes under a point.
sidebar:
  order: 7
claims:
  - says: The Map tab draws a dot per activity in the sport's colour, clusters dots when they are close, fades them over a year, and draws tracks from zoom 11.
    proof: src/features/maps/lib/regionalMapLayerSpecs.ts
  - says: The map's filters are sport chips, a period, date, distance, duration and climb sliders, and a name search that lists five at most.
    proof: src/features/maps/lib/mapPeriod.ts
  - says: Map layers turns on 3D, Activities, Sections, Heatmap and Routes, and holds fit all activities.
    proof: src/features/maps/components/MapLayersMenu.tsx
  - says: Sections appear on their own from zoom 13 and go below zoom 11 until you switch them yourself.
    proof: src/features/maps/hooks/useSectionAutoToggle.ts
  - says: With the heatmap on, tapping bare map from zoom 11 lists the activities under the tap, grouped by route and section.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/under_point.rs
  - says: At most 500 activities are listed under a tap and 100 tracks are drawn.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/under_point.rs
  - says: The raised filters' Apply to heatmap switch decides whether the filter also narrows the heatmap and what a tap under it lists.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/tiles/kept.rs
---

The **{{label navigation.map}}** tab shows all of your activities on one map.

{{walk tab-map}}

## What you see

Each activity is a dot in its sport's colour, so a run loop and a cycling loop look different. Dots close together cluster into one with a count. A dot fades with age, from full colour for a recent one to about a third for one a year old or more. Zoom in to about the width of a city and tracks are drawn. The map opens on all time and where you left it.

## Filters

The sheet at the bottom has two heights. Lowered, it shows sport chips with counts, the period, and a count line. Raised, with **{{label mapScreen.showFilters}}**, it adds a name search and sliders for date, distance, duration and climb. A slider moves the filter once you let go of a handle. **{{label mapScreen.applyFilterToHeatmap}}** sets whether the filter also narrows the heatmap. On, the heatmap shows only the activities the filter keeps. Off, the heatmap shows the whole library while the dots and tracks still follow the filter. The switch is dimmed, with the reason, while the heatmap is off under Settings or hidden in **{{label maps.layers}}**.

With route matching on and a route or section in the library, the period row ends with **{{label settings.routesAndSections}}**, which opens the Routes list.

- **Period:** all time, this year, six months, three months, a month, a week.
- **Date:** a custom range of days, which the period button then names. Choosing a period again replaces it.
- **Distance and duration:** a low and a high end, spanning the shortest and longest of the sports chosen. Distance is in miles on an imperial setting.
- **Climb:** the Climb button offers Total and Per km (Per mile on imperial units) over one bar, as the feed does, and the two combine. An activity with no climb, or under a kilometre for Per km, is left out while the bar is set. The lowered sheet names a set climb and clears it with the other hidden filters. The button is absent when no activity has a climb.
- **Name:** at most five matches. Choose one and the map moves to it and opens its popup.

The count line reads like "40 activities · 38 on the map". Tap it to see how many have no GPS and how many are still downloading. <!-- figure: an example of the count line, not a stored figure -->

## Layers

**{{label maps.layers}}** opens with Light, Dark and Satellite side by side, and one tap sets the map style you want. Satellite is greyed out offline. Below that it switches 3D terrain, Activities, Sections, Heatmap and Routes on or off, each with a key to what its colours mean. It also holds **{{label maps.fitAll}}**. Routes start off. Activities, the heatmap and routes are remembered between visits. Sections and 3D are not.

{{walk map-layers}}

Sections turn themselves on when you zoom in close and off when you zoom out, until you switch them yourself. They need route matching on.

The other round buttons jump once to where you are and straighten a turned map. 3D terrain tilts the map you are looking at.

## Tapping the map

- A cluster zooms in to what it holds.
- Dots on the same spot fan out.
- An activity, a section or a route opens a popup. When several sections lie under the tap, you are asked which.

## What passes under a point

With the heatmap on, tap bare map once you are zoomed in far enough for tracks to draw, and Veloq lists what has been there. The sheet is headed **{{label mapScreen.underPoint}}** and groups the activities by route, by section, and "not in a route". With two kinds of group, a filter picks one. Choose a group and its tracks are drawn, and an arrow opens the route or section.

The sheet lists at most 500 activities and draws at most 100 tracks, and says "of" when it drew fewer than it found. Where the tap lands counts for a little distance around it, so a tap beside the road still finds the road. <!-- figure: the limits in persistence/under_point.rs -->

## The heatmap

Switch it on from the layers, or turn it off and delete its tiles under Settings, Maps. It is drawn on your phone from your own tracks. How, and what the colours mean, is in [the heatmap](../../maps-and-charts/advanced/the-heatmap/). Map styles, satellite and 3D are in [map styles and satellite coverage](../../maps-and-charts/advanced/map-styles-and-satellite/) and [3D terrain](../../maps-and-charts/advanced/terrain-3d/). Maps you have looked at stay for use offline: [offline maps](../../maps-and-charts/advanced/offline-maps/).
