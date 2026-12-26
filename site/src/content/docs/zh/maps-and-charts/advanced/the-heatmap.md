---
title: 热力图
description: 你的轨迹怎么变成热力，什么会让一次活动不出现在里面，以及保存它要花多少。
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

热力图就是你保存的每一次活动叠在同一张地图上，去得越多的地方越亮。它是在手机上根据你自己的轨迹绘制的，不会发到任何地方。

{{diagram activity-on-heatmap}}

## 热力是怎么画的

后台会把热力图画成地图图块。每当有轨迹被保存、修改或删除，它就会自己开始，所以你从来不用去要求它。你骑过的每一条线都会铺进图块里，线重叠的地方，热力会叠加。

一个像素的热力随后被归入五档之一，从通过次数最少到最多。分档的界限是满热力的 0.15、0.35、0.6 和 0.85，正好落在界限上的值归入下面一档。要通过多少次才能达到满热力，取决于缩放级别：放得越大，落在一个像素上的线越少，所以越快饱和。

图块只画一次。每一种底图都会得到它自己颜色的热力图块，所以热力图在浅色地图、深色地图和卫星影像上都看得清楚，在卫星影像上热力还会多一圈一像素的光晕。这一遍画的是整个资料库需要的缩放级别。最深的几级图块占了整棵树的大部分，所以它们是在地图要用的时候才画，而不是事先全画好。

## 隐藏一次活动

你不想让它出现在热力图上的活动，比如从你家门口出发的通勤，可以隐藏。活动的更多菜单里有 **{{label activityDetail.hideFromHeatmap}}** 和 **{{label activityDetail.showOnHeatmap}}**。隐藏只是让这次活动不出现在热力图上，它仍然在你的动态、统计和路段里。下一遍会重新画出没有它的图块。

每一次被隐藏的活动都列在地图设置的 **{{label settings.heatmapHiddenTitle}}** 下，旁边有 **{{label settings.heatmapHiddenShow}}**，所以不用打开活动就能撤销这个选择。

## 开关和它的开销

地图设置里的 **{{label settings.heatmapGeneration}}** 这一行用来开关热力图。开着的时候，这一行会显示图块用了多少存储空间。关掉会停下正在进行的绘制，并删除图块来腾出空间，打开则会重新开始绘制。

{{walk settings-maps}}

## 在地图上查看

地图的图层菜单里的 **{{label maps.layerHeatmap}}** 可以在地图上显示或隐藏热力图。点一下热力图上的某个点，会打开一个面板，列出经过那里的活动、路线和路段。
