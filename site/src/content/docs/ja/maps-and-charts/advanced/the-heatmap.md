---
title: ヒートマップ
description: トラックがヒートになるしくみ、アクティビティを隠す方法、保持にかかるコスト。
sidebar:
  order: 1
translatedFrom: c25a1f3341f6f4b2b6bfa9adbbb54398188d0e02
claims:
  - says: The heatmap is drawn on the phone from stored GPS tracks, by a background pass that starts whenever a track is stored, changed or removed.
    proof: src/features/maps/lib/heatmapTiles.ts
  - says: A tile's heat is one of five steps, and the step edges on the normalised intensity are 0.15, 0.35, 0.6 and 0.85, with a value on an edge in the step below it.
    proof: modules/veloqrs/rust/veloqrs/src/heatmap/raster.rs#STEP_EDGES
  - says: Deeper zooms lay fewer passes over a pixel, so they reach full heat sooner.
    proof: modules/veloqrs/rust/veloqrs/src/heatmap/raster.rs#exposure_for_zoom
  - says: The tile set is drawn once and each base map gets it in its own colours, light, dark or satellite, and the satellite base also gets a one-pixel halo around heat.
    proof: modules/veloqrs/rust/veloqrs/src/heatmap/raster.rs#HeatmapBase
  - says: The pass draws every zoom the whole library needs up to a limit, and deeper tiles are drawn when the map asks for one.
    proof: modules/veloqrs/rust/veloqrs/src/heatmap/raster.rs#HeatmapConfig
  - says: A hidden activity is left out of the pass, and stays in every list, statistic and section.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/tiles/mod.rs#heatmap_hidden
  - says: The Settings list of hidden activities shows each one with a Show action.
    proof: src/features/settings/components/HeatmapHiddenList.tsx#HeatmapHiddenList
  - says: An activity's overflow menu hides it from the heatmap or shows it again.
    proof: src/features/activity/components/ActivityOverflowMenu.tsx
  - says: Turning the heatmap off stops the work in progress and deletes the tiles, and turning it on starts it again; the switch shows what the tiles use.
    proof: src/features/settings/components/HeatmapRow.tsx#HeatmapRow
  - says: A tap on the heatmap lists the activities, routes and sections that pass under that point.
    proof: src/features/maps/lib/underPointSheet.ts
---
ヒートマップは、保存したすべてのアクティビティを 1 つのマップに重ねて、通った回数が多いところほど明るくしたものです。あなた自身のトラックからスマホ上で描かれ、どこにも送られません。

{{diagram activity-on-heatmap}}

## ヒートの描き方

バックグラウンドの処理が、ヒートマップをマップタイルとして描きます。トラックが保存、変更、削除されるたびに自動で始まるので、自分で頼む必要はありません。走った線はそれぞれタイルに敷かれ、線が重なるところでは、ヒートが足し合わされます。

ピクセルのヒートは、通過が最も少ないものから最も多いものまで、5 段階に振り分けられます。境界は、最大ヒートの 0.15、0.35、0.6、0.85 で、ちょうど境界の値は、その下の段階に入ります。最大ヒートに達するまでに何回の通過が要るかは、ズームによって変わります。ズームインすると、1 つのピクセルに重なる線が少なくなるので、飽和が早く来ます。

タイルは 1 度だけ描かれます。各ベースマップには、それぞれの色で渡されるので、ヒートマップは、ライトマップでも、ダークマップでも、衛星画像の上でも読め、衛星画像の上では、ヒートに 1 ピクセルのふちも付きます。この処理は、ライブラリ全体に必要なズームを描きます。いちばん深いタイルがツリーの大部分を占めるので、あらかじめすべてを描くのではなく、マップがそれを求めたときに描きます。

## アクティビティを隠す

玄関から出る通勤のように、ヒートマップに載せたくないアクティビティは、隠せます。アクティビティのオーバーフローメニューに、**{{label activityDetail.hideFromHeatmap}}** と **{{label activityDetail.showOnHeatmap}}** があります。隠しても、アクティビティはフィード、統計、セクションに残ります。ヒートマップだけが除外し、次の処理が、それなしでタイルを描き直します。

隠したアクティビティは、マップ設定の **{{label settings.heatmapHiddenTitle}}** にすべて一覧され、隣に **{{label settings.heatmapHiddenShow}}** があるので、アクティビティを開かなくても選択を元に戻せます。

## スイッチとそのコスト

マップ設定の **{{label settings.heatmapGeneration}}** の行で、ヒートマップのオンとオフを切り替えます。オンのあいだ、行にはタイルが使っているストレージの量が出ます。オフにすると、進行中の描画が止まり、容量を空けるためにタイルが削除されます。オンにすると、処理が再び始まります。

{{walk settings-maps}}

## マップで読む

マップのレイヤーメニューの **{{label maps.layerHeatmap}}** で、マップ上のヒートマップを表示、非表示にします。ヒートマップ上の点をタップすると、その下を通るアクティビティ、ルート、セクションのシートが開きます。
