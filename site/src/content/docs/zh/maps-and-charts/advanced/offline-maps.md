---
title: 离线地图
description: 手机保存了什么，让地图在没有网络时也能画出来，最多能保存多少，以及图块缺失时它怎么办。
sidebar:
  order: 4
translatedFrom: a75667e8a9a4b91f948628acf2616242d38b4538
claims:
  - says: Every map tile goes through one tile store on the phone, which can size it, evict from it and pre-seed it.
    proof: modules/veloqrs/rust/veloqrs/src/basemap/mod.rs
  - says: The store holds ordinary tiles as they are browsed and a pinned base fetched around where your activities are, and a full store drops the least recently read ordinary tiles first.
    proof: modules/veloqrs/rust/veloqrs/src/basemap/store.rs#put_inner
  - says: The pinned base is the low zooms around the bounds of your own activities, fetched after a sync stores a track, and costs at most the ground budget.
    proof: modules/veloqrs/rust/veloqrs/src/basemap/preseed.rs#GROUND_BUDGET_BYTES
  - says: The switch that keeps the base is on until turned off, and with it off, or with 3D terrain off for every activity type, a sync fetches no ground or height tiles.
    proof: modules/veloqrs/rust/veloqrs/src/basemap/preseed.rs#allowed_passes
  - says: The two lowest zooms of the world are carried inside the app, outside the store, its limit and its eviction.
    proof: modules/veloqrs/rust/veloqrs/src/basemap/bundled.rs
  - says: The tile limit has a short list of choices and an installed value off the list is moved to the nearest choice at or below it.
    proof: src/features/maps/lib/tileCacheBudget.ts#clampTileCacheBudgetMb
  - says: A tile host that answered 404 for a tile is not asked again for that tile or any under it, and a timeout or a server error is asked again.
    proof: modules/veloqrs/rust/veloqrs/src/basemap/notfound.rs
  - says: Satellite imagery and the 3D height tiles are not kept in caches of their own; offline the map falls back to the vector basemap.
    proof: src/features/maps/lib/tileCacheBudget.ts#LEGACY_SATELLITE_CACHE
  - says: Heatmap tiles are drawn from your tracks and kept apart from the map tile store.
    proof: src/features/maps/lib/heatmapTiles.ts
---

Veloq 用图块来绘制地图。图块是一小块方形的地图，从图块服务器获取。这一页说明手机保存哪些图块，以及没有网络时它怎么做。

## 保存了什么

所有地图图块都通过手机上的同一个存储，分两种。

- **你看过的图块。**你平移到某个地方，它的图块就会保存下来，下次用。
- **你自己活动周围的底图。**同步存下轨迹之后，应用会获取你的活动去过的地方周围的低缩放级别图块，并把它们固定住。固定的图块是最后才会被清掉的。所以同步之后断网的手机，仍然有你走过的地方的地图，而在别处随手平移留下的图块，早就被清掉了。

底图的上限是 {{fact maps.groundSeedMb}} MB。世界地图最低的两级缩放根本不在存储里：它们内置在应用里，所以世界地图在最远的视角下也能画出海岸线。它们不计入上限，也永远不会被清掉。

{{diagram map-tile-answered}}

## 上限

**{{label settings.tileCacheLimit}}** 是存储最多能容纳的量。可选的是 {{fact maps.tileBudgetChoicesMb}} MB，默认是 {{fact maps.tileBudgetDefaultMb}} MB。存储满了的时候，最久没读过的图块先清掉，固定的底图最后清。手机上的数值如果已经不在列表里，会调到不超过它的最大选项，如果是一个从来就不是上限的数值，就用默认值。这一行会显示已经用了上限的多少。

上限下面的 **{{label settings.tileCacheKeepAreas}}** 决定同步时是否获取底图。它默认是开的。关掉后，不再新获取地面和高程图块。已经保存的图块会保留，直到被上限清掉。所有活动类型的 3D 地形都关闭时，高程图块也会暂停获取。

## 不保存什么

卫星影像不保存，所以离线时没有，影像和 3D 高程图块也都没有自己的缓存。离线时，设为卫星的地图会改画矢量地图，因为存储里有它，见[地图样式与卫星覆盖范围](../map-styles-and-satellite/)。3D 高程图块会在后台围绕你自己骑行的道路获取，放进同一个存储，见 [3D 地形](../terrain-3d/)。

热力图是分开的。它在手机上根据你的轨迹绘制，不需要网络，有自己的存储和自己的开关，见[热力图](../the-heatmap/)。

## 拿不到图块时

图块服务器保存的是某个国家的影像，而国家不是矩形，所以靠近边境的地图，可能会索取服务器没有的那片地面。服务器会回答它没有这个图块。Veloq 会记住这个回答，对这个图块和它下面的所有图块都记住，所以平移回同一片地方时不会再问。只记住这一种回答：超时或服务器出错只是服务器一时不顺，图块还会再去要。
