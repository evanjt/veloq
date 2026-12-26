---
title: マップとチャート
description: 地図がどう描かれるか、画像とタイルがどこから来るか、ゾーンと新しい場所の数字がどう計算されるか。
sidebar:
  order: 3
translatedFrom: dcbf7d6b7c2baa94c7cb124296aec4be53e59f0e
claims:
  - says: The heatmap, the map styles, 3D terrain and the offline tile limit are set under Maps in Settings, and the map's own layers menu switches the heatmap on a map.
    proof: src/features/settings/components/MapsSection.tsx#MapsSection
---
Veloq の地図は、スマホの上で描かれます。スマホが保持しているタイルと、自分で計算するいくつかのものを使います。ヒートマップはあなた自身のトラックから、画像はその場所にいちばん合うソースから、地形は標高タイルから作られます。チャートも、数字に対して同じ考え方です。これらのページでは、それぞれが何をするのか、できないときはどうなるのかを説明します。

ほとんどの設定は、設定の「マップ」で変えられます。下のページは、その背後にある方法を知りたいときのものです。

画面そのもの、つまりマップタブとアクティビティの地図については、[activities and the map](../activities-and-the-map/) を見てください。

## 詳細

- [The heatmap](advanced/the-heatmap/)
- [Map styles and satellite coverage](advanced/map-styles-and-satellite/)
- [3D terrain](advanced/terrain-3d/)
- [Offline maps](advanced/offline-maps/)
- [Time in zones](advanced/time-in-zones/)
- [New ground](advanced/new-ground/)
