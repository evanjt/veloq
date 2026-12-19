---
title: Maps and charts
description: How the maps are drawn, where their imagery and tiles come from, and how the zones and new-ground figures are worked out.
sidebar:
  order: 3
claims:
  - says: The heatmap, the map styles, 3D terrain and the offline tile limit are set under Maps in Settings, and the map's own layers menu switches the heatmap on a map.
    proof: src/features/settings/components/MapsSection.tsx#MapsSection
---

A map in Veloq is drawn on the phone, from tiles it keeps and from a few things it works out itself: the heatmap from your own tracks, the imagery from the best source for where you are, the terrain from height tiles. A chart is the same idea over numbers. These pages say what each one does and what it does when it cannot.

You change most of this under Settings, Maps. The pages below are for when you want the method behind it.

For the screens themselves, the map tab and the activity's map, see [activities and the map](../activities-and-the-map/).

## The detail

- [The heatmap](advanced/the-heatmap/)
- [Map styles and satellite coverage](advanced/map-styles-and-satellite/)
- [3D terrain](advanced/terrain-3d/)
- [Offline maps](advanced/offline-maps/)
- [Time in zones](advanced/time-in-zones/)
- [New ground](advanced/new-ground/)
