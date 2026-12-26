---
title: "Mapy i wykresy"
description: "Jak rysowane są mapy, skąd pochodzą ich zdjęcia i kafelki oraz jak liczone są strefy i liczby nowego terenu."
sidebar:
  order: 3
translatedFrom: dcbf7d6b7c2baa94c7cb124296aec4be53e59f0e
claims:
  - says: The heatmap, the map styles, 3D terrain and the offline tile limit are set under Maps in Settings, and the map's own layers menu switches the heatmap on a map.
    proof: src/features/settings/components/MapsSection.tsx#MapsSection
---

Mapa w Veloq jest rysowana na telefonie, z kafelków, które przechowuje, i z kilku rzeczy, które liczy sam: mapa cieplna z twoich własnych śladów, zdjęcia z najlepszego źródła dla miejsca, w którym jesteś, teren z kafelków wysokości. Wykres to ten sam pomysł nad liczbami. Te strony mówią, co każde z nich robi i co robi, gdy nie może.

Większość tego zmieniasz w Ustawieniach, Mapy. Poniższe strony są na wypadek, gdy chcesz poznać metodę, która za tym stoi.

Same ekrany, kartę mapy i mapę aktywności, opisuje [aktywności i mapa](../activities-and-the-map/).

## Szczegóły

- [Mapa cieplna](advanced/the-heatmap/)
- [Style map i zasięg satelity](advanced/map-styles-and-satellite/)
- [Teren 3D](advanced/terrain-3d/)
- [Mapy offline](advanced/offline-maps/)
- [Czas w strefach](advanced/time-in-zones/)
- [Nowy teren](advanced/new-ground/)
