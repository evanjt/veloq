---
title: Cartes et graphiques
description: Comment les cartes sont dessinées, d'où viennent leur imagerie et leurs tuiles, et comment se calculent les zones et le chiffre des terrains nouveaux.
sidebar:
  order: 3
translatedFrom: dcbf7d6b7c2baa94c7cb124296aec4be53e59f0e
claims:
  - says: The heatmap, the map styles, 3D terrain and the offline tile limit are set under Maps in Settings, and the map's own layers menu switches the heatmap on a map.
    proof: src/features/settings/components/MapsSection.tsx#MapsSection
---

Une carte dans Veloq est dessinée sur le téléphone, à partir de tuiles qu'il garde et de quelques éléments qu'il calcule lui-même : la carte de chaleur à partir de tes propres tracés, l'imagerie depuis la meilleure source pour l'endroit où tu es, le relief à partir de tuiles d'altitude. Un graphique suit la même idée appliquée à des chiffres. Ces pages disent ce que fait chacun, et ce qu'il fait quand il n'y arrive pas.

Tu changes l'essentiel de tout ça sous Réglages, Maps. Les pages ci-dessous sont pour quand tu veux connaître la méthode derrière.

Pour les écrans eux-mêmes, l'onglet carte et la carte de l'activité, voir [activités et carte](../activities-and-the-map/).

## Le détail

- [La carte de chaleur](advanced/the-heatmap/)
- [Styles de carte et couverture satellite](advanced/map-styles-and-satellite/)
- [Relief en 3D](advanced/terrain-3d/)
- [Cartes hors ligne](advanced/offline-maps/)
- [Le temps par zone](advanced/time-in-zones/)
- [Terrains nouveaux](advanced/new-ground/)
