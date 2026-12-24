---
title: Karten und Diagramme
description: Wie die Karten gezeichnet werden, woher ihre Bilder und Kacheln kommen und wie die Werte für Zonen und neues Terrain berechnet werden.
sidebar:
  order: 3
translatedFrom: dcbf7d6b7c2baa94c7cb124296aec4be53e59f0e
claims:
  - says: The heatmap, the map styles, 3D terrain and the offline tile limit are set under Maps in Settings, and the map's own layers menu switches the heatmap on a map.
    proof: src/features/settings/components/MapsSection.tsx#MapsSection
---

Eine Karte in Veloq wird auf dem Telefon gezeichnet, aus Kacheln, die es behält, und aus einigen Dingen, die es selbst berechnet: die Heatmap aus deinen eigenen Strecken, die Luftbilder aus der besten Quelle für deinen Standort, das Gelände aus Höhenkacheln. Ein Diagramm ist dieselbe Idee über Zahlen. Diese Seiten sagen, was jedes davon tut und was es tut, wenn es das nicht kann.

Das meiste davon änderst du unter Einstellungen, Karten. Die Seiten unten sind für den Fall, dass du die Methode dahinter wissen willst.

Für die Bildschirme selbst, den Karten-Tab und die Karte einer Aktivität, siehe [Aktivitäten und die Karte](../activities-and-the-map/).

## Die Details

- [Die Heatmap](advanced/the-heatmap/)
- [Kartenstile und Satellitenabdeckung](advanced/map-styles-and-satellite/)
- [3D-Gelände](advanced/terrain-3d/)
- [Offline-Karten](advanced/offline-maps/)
- [Zeit in Zonen](advanced/time-in-zones/)
- [Neues Terrain](advanced/new-ground/)
