---
title: Mapas y gráficos
description: Cómo se dibujan los mapas, de dónde vienen sus imágenes y teselas, y cómo se calculan las zonas y las cifras de terreno nuevo.
sidebar:
  order: 3
translatedFrom: dcbf7d6b7c2baa94c7cb124296aec4be53e59f0e
claims:
  - says: The heatmap, the map styles, 3D terrain and the offline tile limit are set under Maps in Settings, and the map's own layers menu switches the heatmap on a map.
    proof: src/features/settings/components/MapsSection.tsx#MapsSection
---

Un mapa en Veloq se dibuja en el móvil, a partir de teselas que guarda y de algunas cosas que calcula él mismo: el mapa de calor con tus propios trazados, las imágenes de la mejor fuente para donde estás, el relieve a partir de teselas de altura. Un gráfico es la misma idea sobre números. Estas páginas explican qué hace cada uno y qué hace cuando no puede.

Casi todo esto se cambia en Ajustes, Mapas. Las páginas de abajo son para cuando quieres el método detrás.

Para las pantallas en sí, la pestaña del mapa y el mapa de la actividad, mira [actividades y el mapa](../activities-and-the-map/).

## El detalle

- [El mapa de calor](advanced/the-heatmap/)
- [Estilos de mapa y cobertura satelital](advanced/map-styles-and-satellite/)
- [Relieve 3D](advanced/terrain-3d/)
- [Mapas sin conexión](advanced/offline-maps/)
- [Tiempo en zonas](advanced/time-in-zones/)
- [Terreno nuevo](advanced/new-ground/)
