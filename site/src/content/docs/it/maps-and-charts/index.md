---
title: Mappe e grafici
description: Come vengono disegnate le mappe, da dove arrivano immagini e tessere, e come si calcolano le zone e le cifre di terreno nuovo.
sidebar:
  order: 3
translatedFrom: dcbf7d6b7c2baa94c7cb124296aec4be53e59f0e
claims:
  - says: The heatmap, the map styles, 3D terrain and the offline tile limit are set under Maps in Settings, and the map's own layers menu switches the heatmap on a map.
    proof: src/features/settings/components/MapsSection.tsx#MapsSection
---

Una mappa in Veloq viene disegnata sul telefono, a partire da tessere che conserva e da alcune cose che calcola da sé: la heatmap dai tuoi tracciati, le immagini dalla fonte migliore per dove ti trovi, il terreno dalle tessere di altitudine. Un grafico è la stessa idea sopra dei numeri. Queste pagine dicono cosa fa ciascuno e cosa fa quando non ci riesce.

Gran parte di tutto questo si cambia in Settings, Maps. Le pagine qui sotto servono quando vuoi il metodo che c'è dietro.

Per le schermate vere e proprie, la scheda della mappa e la mappa dell'attività, vedi [attività e mappa](../activities-and-the-map/).

## Il dettaglio

- [La heatmap](advanced/the-heatmap/)
- [Stili di mappa e copertura satellitare](advanced/map-styles-and-satellite/)
- [Terreno 3D](advanced/terrain-3d/)
- [Mappe offline](advanced/offline-maps/)
- [Tempo nelle zone](advanced/time-in-zones/)
- [Terreno nuovo](advanced/new-ground/)
