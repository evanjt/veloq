---
title: 地图
description: 所有活动在同一张地图上、它的筛选和图层、点一下会发生什么，以及一个点上经过了哪些活动。
sidebar:
  order: 7
translatedFrom: 98065b794518dc79b050e7c25e3d4f309326e82b
claims:
  - says: The Map tab draws a dot per activity in the sport's colour, clusters dots when they are close, fades them over a year, and draws tracks from zoom 11.
    proof: src/features/maps/lib/regionalMapLayerSpecs.ts
  - says: The map's filters are sport chips, a period, date, distance, duration and climb sliders, and a name search that lists five at most.
    proof: src/features/maps/lib/mapPeriod.ts
  - says: Map layers turns on 3D, Activities, Sections, Heatmap and Routes, and holds fit all activities.
    proof: src/features/maps/components/MapLayersMenu.tsx
  - says: Sections appear on their own from zoom 13 and go below zoom 11 until you switch them yourself.
    proof: src/features/maps/hooks/useSectionAutoToggle.ts
  - says: With the heatmap on, tapping bare map from zoom 11 lists the activities under the tap, grouped by route and section.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/under_point.rs
  - says: At most 500 activities are listed under a tap and 100 tracks are drawn.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/under_point.rs
  - says: The raised filters' Apply to heatmap switch decides whether the filter also narrows the heatmap and what a tap under it lists.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/tiles/kept.rs
---

**{{label navigation.map}}** 标签页把你所有的活动放在一张地图上。

{{walk tab-map}}

## 你会看到什么

每次活动是一个点，颜色是它运动类型的颜色，所以一圈跑步和一圈骑行看起来不一样。靠得近的点会聚成一个带数字的点。点会随时间变淡，近期的是原色，满一年或更久的大约只剩三分之一。放大到大约一座城市的宽度，就会画出轨迹。地图打开时显示全部时间，并停在你上次离开的位置。

## 筛选

底部的面板有两种高度。放低时，它显示带数量的运动标签、时间段和一行计数。用 **{{label mapScreen.showFilters}}** 升高后，会多出名称搜索，以及日期、距离、时长和爬升的滑杆。松开滑块后，滑杆才会生效。**{{label mapScreen.applyFilterToHeatmap}}** 决定筛选是否也会收窄热力图。打开时，热力图只显示筛选保留的活动。关闭时，热力图显示整个资料库，而点和轨迹仍跟随筛选。如果热力图在“设置”里被关闭，或在 **{{label maps.layers}}** 里被隐藏，这个开关会变灰，并写明原因。

开启路线匹配，并且资料库里有路线或路段时，时间段这一行的末尾会多出 **{{label settings.routesAndSections}}**，点它会打开路线列表。

- **时间段：** 全部时间、今年、六个月、三个月、一个月、一周。
- **日期：** 自定义的日期范围，时间段按钮随后会显示它。再次选择时间段会替换它。
- **距离和时长：** 有下限和上限，范围涵盖所选运动中最短和最长的。英制设置下距离以英里计。
- **爬升：** 爬升按钮和动态里一样，可在“总计”和“每公里”（英制单位下为“每英里”）之间选择，共用一条滑杆，两者可以叠加。没有爬升的活动，或在“每公里”下不到一公里的活动，在滑杆被设置期间会被排除。放低的面板会写明已设置的爬升，并与其他被隐藏的筛选一起清除。如果没有任何活动有爬升，这个按钮就不会出现。
- **名称：** 最多五个匹配。选一个，地图就会移到它那里并打开它的弹窗。

计数行读起来像“40 次活动 · 地图上 38 次”。点它可以看到有多少没有 GPS，有多少还在下载。 <!-- figure: an example of the count line, not a stored figure -->

## 图层

**{{label maps.layers}}** 打开时，浅色、深色和卫星并排摆着，点一下就能设定你想要的地图样式。卫星在离线时是灰的。再往下，可以打开或关闭 3D 地形、活动、路段、热力图和路线，每一项都带着一个说明颜色含义的图例。它还包含 **{{label maps.fitAll}}**。路线起初是关闭的。活动、热力图和路线会在两次访问之间被记住。路段和 3D 不会。

{{walk map-layers}}

放大到很近时，路段会自动打开，缩小时自动关闭，直到你自己去切换它。它们需要开启路线匹配。

其他圆形按钮可以一次性跳到你的位置，以及把转过的地图摆正。3D 地形会让你正在看的地图倾斜。

## 点击地图

- 点聚合点会放大到它里面的内容。
- 位置相同的点会散开。
- 点一次活动、路段或路线会打开弹窗。当点击处下面有几个路段时，会问你要哪一个。

## 一个点上经过的活动

开启热力图后，放大到足以画出轨迹时，在空白的地图处点一下，Veloq 就会列出曾经到过那里的活动。面板的标题是 **{{label mapScreen.underPoint}}**，它把活动按路线、按路段以及“不在路线中”分组。如果有两种分组，可以用筛选选一种。选一个分组，它的轨迹就会被画出来，旁边的箭头会打开那条路线或路段。

面板最多列出 500 次活动，最多画出 100 条轨迹，画出的比找到的少时，会用“共”来说明。你点击的位置周围一小段距离也算在内，所以点在路边也能找到那条路。 <!-- figure: the limits in persistence/under_point.rs -->

## 热力图

在图层里打开它，或者在“设置”的“地图”里关闭它并删除它的瓦片。它是在你的手机上，用你自己的轨迹绘制的。怎么画、颜色代表什么，参见[热力图](../../maps-and-charts/advanced/the-heatmap/)。地图样式、卫星和 3D 参见[地图样式与卫星覆盖](../../maps-and-charts/advanced/map-styles-and-satellite/)和 [3D 地形](../../maps-and-charts/advanced/terrain-3d/)。你看过的地图会保留下来供离线使用：[离线地图](../../maps-and-charts/advanced/offline-maps/)。
