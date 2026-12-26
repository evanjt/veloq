---
title: Kort og diagrammer
description: Hvordan kortene tegnes, hvor deres billeder og fliser kommer fra, og hvordan zonerne og tallene for nyt terræn regnes ud.
sidebar:
  order: 3
translatedFrom: dcbf7d6b7c2baa94c7cb124296aec4be53e59f0e
claims:
  - says: The heatmap, the map styles, 3D terrain and the offline tile limit are set under Maps in Settings, and the map's own layers menu switches the heatmap on a map.
    proof: src/features/settings/components/MapsSection.tsx#MapsSection
---

Et kort i Veloq bliver tegnet på telefonen ud fra fliser, den gemmer, og nogle ting, den regner ud selv: heatmappet ud fra dine egne spor, billederne fra den bedste kilde, hvor du er, og terrænet fra højdefliser. Et diagram er den samme idé over tal. Disse sider fortæller, hvad hver af dem gør, og hvad den gør, når den ikke kan.

Det meste ændrer du under Indstillinger, Kort. Siderne nedenfor er til, når du vil se metoden bag.

Til selve skærmene, kortfanen og aktivitetens kort, se [aktiviteter og kortet](../activities-and-the-map/).

## Detaljerne

- [Heatmappet](advanced/the-heatmap/)
- [Kortstilarter og satellitdækning](advanced/map-styles-and-satellite/)
- [3D-terræn](advanced/terrain-3d/)
- [Offlinekort](advanced/offline-maps/)
- [Tid i zoner](advanced/time-in-zones/)
- [Nyt terræn](advanced/new-ground/)
