---
title: オフラインマップ
description: 接続がなくてもマップが描かれるようにスマホが保存するもの、保存できる量、タイルがないときの動き。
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
Veloq は、タイルからマップを描きます。タイルは、タイルホストから取得する、マップの小さな正方形です。このページでは、スマホがどのタイルを保存し、接続がないときに何をするかを説明します。

## 保存されるもの

すべてのマップタイルは、スマホ上の 1 つのストアを通り、2 種類があります。

- **見たタイル。** どこかをパンすると、次のためにそのタイルが保存されます。
- **自分のアクティビティの周りの基盤。** 同期でトラックが保存されると、アプリは、アクティビティがあった場所の周りの低いズームを取得して、固定します。固定されたタイルは、最後に消されます。そのため、同期したあとで接続を失ったスマホにも、走った土地のマップが残り、ほかの場所で適当にパンしたぶんは、それよりずっと先に捨てられます。

基盤は {{fact maps.groundSeedMb}} MB が上限です。世界のいちばん低い 2 つのズームはストアにまったく入っていません。アプリの中に同梱されているので、いちばん広げても世界の海岸線が描けます。これは上限には数えられず、追い出されることもありません。

{{diagram map-tile-answered}}

## 上限

**{{label settings.tileCacheLimit}}** は、ストアが保持できる最大量です。選択肢は {{fact maps.tileBudgetChoicesMb}} MB で、既定は {{fact maps.tileBudgetDefaultMb}} MB です。ストアがいっぱいになると、最後に読んだのがいちばん前のタイルから先に消え、固定された基盤は最後に消えます。一覧にもう出ない数値を持っているスマホは、それ以下で最大の選択肢に移され、上限であったことのない数値を持っているスマホは、既定値になります。行には、上限のどれだけを使っているかが出ます。

上限の下にある **{{label settings.tileCacheKeepAreas}}** は、同期で基盤をそもそも取得するかを決めます。既定ではオンです。オフにすると、地面と高さのタイルの新しい取得が止まります。すでに保存したタイルは、上限で追い出されるまで残ります。高さのタイルは、3D 地形がすべてのアクティビティの種類でオフのあいだも待機します。

## 保存されないもの

衛星画像は保存されないので、オフラインにはなく、画像も 3D の高さのタイルも、独自のキャッシュを持ちません。オフラインでは、衛星に設定したマップは、ストアが保存しているベクターマップを描きます。[マップスタイルと衛星画像の対応範囲](../map-styles-and-satellite/)を見てください。3D の高さのタイルは、あなた自身の道の周りについて、バックグラウンドで同じストアに取得されます。[3D 地形](../terrain-3d/)を見てください。

ヒートマップは別です。トラックからスマホ上で描かれ、接続は要らず、独自のストレージと独自のスイッチがあります。[ヒートマップ](../the-heatmap/)を見てください。

## タイルが手に入らないとき

タイルホストは国ごとの画像を持っていますが、国は四角ではないので、国境の近くのマップは、ホストが持っていない地面を求めることがあります。ホストは、そのタイルはないと答えます。Veloq はその答えを、そのタイルと、その下のすべてのタイルについて覚えるので、同じ地面にパンして戻っても、また問い合わせることはありません。覚えるのはその答えだけです。タイムアウトやサーバーエラーは、ホストが一時的に調子が悪いだけなので、そのタイルは改めて問い合わせます。
