---
title: 3D 地形
description: マップが 3D で開くとき、カメラの選ばれ方、高さのタイルがないときに起きること。
sidebar:
  order: 3
translatedFrom: 75a98b27064140d53b29cae42f3ec843311f0692
claims:
  - says: The 3D terrain setting is Off, Smart or Always, and an activity type can override it.
    proof: src/features/settings/components/MapsSection.tsx#TERRAIN_MODES
  - says: Smart opens a route in 3D only when its highest and lowest points are at least the minimum relief apart and that height is at least the stated proportion of the route's extent.
    proof: src/features/maps/lib/cameraAngle.ts#SMART_3D_RELIEF_PARTS
  - says: The camera turns to face the high ground, found from how height changes across the route.
    proof: src/features/maps/lib/cameraAngle.ts
  - says: The tilt has three values chosen by the route's relief, and the more relief, the less the camera is tilted.
    proof: src/features/maps/lib/cameraAngle.ts
  - says: Terrain is drawn from height tiles with 1.5 times vertical exaggeration, under a hillshade placed beneath the roads.
    proof: src/features/maps/components/mapStyles.ts#TERRAIN_3D_CONFIG
  - says: Height tiles are kept in the same tile store as the map, and are fetched in the background around the ground your activities cover.
    proof: modules/veloqrs/rust/veloqrs/src/basemap/preseed.rs#seed_terrain_background
  - says: Background height fetching spends at most two fifths of the tile store.
    proof: modules/veloqrs/rust/veloqrs/src/basemap/preseed.rs#seed_terrain_background
  - says: A page that drew without height tiles leaves 3D and shows a notice.
    proof: src/features/maps/hooks/useTerrainFallback.tsx#useTerrainFallback
---
3D 地形は、マップを傾けて、地面の高さを描きます。{{label navigation.settings}} の {{label settings.maps}} にある **{{label settings.terrain3D}}** で設定します。**{{label settings.terrain3DOff}}**、**{{label settings.terrain3DSmart}}**、**{{label settings.terrain3DAlways}}** から選び、アクティビティの種類ごとに、**{{label settings.customiseByActivity}}** で独自の設定もできます。

{{walk settings-maps}}

{{diagram map-opens-in-3d}}

## スマート

スマートは丘のためのものなので、まずルートを見ます。ルートの最高点と最低点の差が {{fact maps.smartReliefMetres}} m 以上あり、その高さがルートの広がりの {{fact maps.smartReliefParts}} 分の 1 以上のときだけ、3D で開きます。アプリも設定の隣にそう書いています。{{label settings.terrain3DSmartHint}} フィードのカードも、アクティビティのマップも、これに従います。

**{{label settings.terrain3DAlways}}** は、このテストを省きます。

## カメラ

スマートがルートを 3D で開くとき、カメラは、ルート全体の高さの変わり方から見つけた高い土地のほうを向き、起伏の大きさで 3 つの傾きのどれかを選びます。起伏が大きいほど、カメラの傾きは小さくなります。自分で動かしたカメラや、すでに表示されているカメラには、手を付けません。

## 地形そのもの

高さは、標高タイルから来ます。地形は、高さを 1.5 倍に伸ばして描かれるので、傾けたとき丘が丘らしく見え、道の下に陰影起伏を敷くので、道は上に残ります。

高さのタイルは、マップタイルと同じタイルストアにあります。トラックを保存する同期のあと、アプリは、あなたが走る土地の周りについてバックグラウンドで取得し、ストアの 5 分の 2 までしか使いません。そのため、自分の道の地形は、一度取得すればオフラインでも使えます。3D 地形がすべてのアクティビティの種類でオフのあいだや、**{{label settings.tileCacheKeepAreas}}** がオフのあいだは、取得しません。[オフラインマップ](../offline-maps/)を見てください。

## 高さのタイルがないとき

見ている場所の高さのタイルが手に入らないマップは、3D のビューの下が平らなマップになってしまいます。そのため、3D を離れて、こう伝えます。「{{label maps.threeDUnavailable}}」
