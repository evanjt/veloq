---
title: Mapas e gráficos
description: Como os mapas são desenhados, de onde vêm as imagens e os tiles, e como os números de zonas e terreno novo são calculados.
sidebar:
  order: 3
translatedFrom: dcbf7d6b7c2baa94c7cb124296aec4be53e59f0e
claims:
  - says: The heatmap, the map styles, 3D terrain and the offline tile limit are set under Maps in Settings, and the map's own layers menu switches the heatmap on a map.
    proof: src/features/settings/components/MapsSection.tsx#MapsSection
---

Um mapa no Veloq é desenhado no celular, a partir de tiles que ele guarda e de algumas coisas que ele calcula sozinho: o heatmap a partir dos seus próprios trajetos, as imagens a partir da melhor fonte para onde você está, o terreno a partir de tiles de altitude. Um gráfico é a mesma ideia sobre números. Estas páginas dizem o que cada um faz e o que faz quando não consegue.

Você altera quase tudo isso em Ajustes, Mapas. As páginas abaixo são para quando você quer o método por trás.

Para as telas em si, a aba do mapa e o mapa da atividade, veja [atividades e o mapa](../activities-and-the-map/).

## Os detalhes

- [O heatmap](advanced/the-heatmap/)
- [Estilos de mapa e cobertura de satélite](advanced/map-styles-and-satellite/)
- [Terreno em 3D](advanced/terrain-3d/)
- [Mapas offline](advanced/offline-maps/)
- [Tempo nas zonas](advanced/time-in-zones/)
- [Terreno novo](advanced/new-ground/)
