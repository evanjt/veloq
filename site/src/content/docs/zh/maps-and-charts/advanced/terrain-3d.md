---
title: 3D 地形
description: 地图什么时候以 3D 打开，镜头是怎么选的，以及高程图块缺失时会怎样。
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

3D 地形会把地图倾斜，并画出地面的高低起伏。它在{{label navigation.settings}}的{{label settings.maps}}里设置，名为 **{{label settings.terrain3D}}**：**{{label settings.terrain3DOff}}**、**{{label settings.terrain3DSmart}}** 或 **{{label settings.terrain3DAlways}}**，每种活动类型也可以在 **{{label settings.customiseByActivity}}** 下有自己的设置。

{{walk settings-maps}}

{{diagram map-opens-in-3d}}

## 智能

智能是为山路准备的，所以它先看路线。只有当路线最高点和最低点相差至少 {{fact maps.smartReliefMetres}} 米，而且这个高差至少是路线范围的 {{fact maps.smartReliefParts}} 分之一时，它才以 3D 打开，应用也在设置旁边这么说明：{{label settings.terrain3DSmartHint}} 动态卡片和活动地图都遵循这一点。

**{{label settings.terrain3DAlways}}** 会跳过这个判断。

## 镜头

智能以 3D 打开一条路线时，镜头会转向高处看过去，高处是根据路线上高度的变化找出来的，再按起伏有多大，在三种倾斜角度里选一种。起伏越大，镜头倾斜得越少。你自己移动过的镜头，或者已经显示出来的镜头，不会被改动。

## 地形本身

高度来自高程图块。地形绘制时高度被拉伸了 1.5 倍，这样倾斜着看时山就像山，道路下面有山体阴影，所以道路始终显示在最上面。

高程图块和地图图块放在同一个图块存储里。同步存下轨迹之后，应用会在后台为你骑行地点周围的地面获取它们，占用不超过存储的五分之二。所以获取过之后，你自己常走的路的地形，离线也能用。所有活动类型的 3D 地形都关闭时，或者 **{{label settings.tileCacheKeepAreas}}** 关闭时，它不会获取，见[离线地图](../offline-maps/)。

## 高程图块缺失时

如果地图拿不到它正在看的地方的高程图块，就会变成 3D 视图下的一张平面地图。所以它会退出 3D，并告诉你：“{{label maps.threeDUnavailable}}”
