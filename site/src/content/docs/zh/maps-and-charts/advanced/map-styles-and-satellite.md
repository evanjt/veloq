---
title: 地图样式与卫星覆盖范围
description: 浅色、深色、卫星和智能各自画什么，以及为什么有些国家的影像清晰、有些不。
sidebar:
  order: 2
translatedFrom: 3729ae6b43bcf6fe0d99545809063e5859d2c19a
claims:
  - says: The map styles are light, dark and satellite, and the choice may also be Smart; each activity type can override the default.
    proof: src/features/maps/components/mapStyles.ts#MapStyleChoice
  - says: Smart draws imagery only when the phone is online and a regional survey covers the ground, and draws the fallback map everywhere else.
    proof: src/features/maps/lib/drawnMapStyle.ts#drawnMapStyle
  - says: The fallback is the theme's own map unless Light or Dark is chosen, and it is offered only while some choice is Smart.
    proof: src/features/settings/components/MapsSection.tsx#MapsSection
  - says: Satellite imagery is never kept on the phone, so a Satellite choice offline draws the theme's map.
    proof: src/features/maps/lib/drawnMapStyle.ts#drawnMapStyle
  - says: Imagery is asked of regional providers first, each answering only the tiles inside its own boxes and zoom range, and a global layer with no box answers everywhere.
    proof: modules/veloqrs/rust/veloqrs/src/basemap/composite.rs#candidates
  - says: Imagery counts as sharp where any regional provider's box shares ground with the map, and the global layer does not count.
    proof: modules/veloqrs/rust/veloqrs/src/basemap/composite.rs#imagery_sharp
  - says: The global layer loses detail past tile zoom 14.
    proof: modules/veloqrs/rust/veloqrs/src/basemap/composite.rs#SATELLITE_COMPOSITE
  - says: A provider that answers a tile with a known blank picture where it has no imagery is treated as having no tile, and the next provider is asked.
    proof: modules/veloqrs/rust/veloqrs/src/basemap/composite.rs#BlankTile
  - says: A global map settles Smart once, from the ground it first opens on, and does not change style as you pan.
    proof: src/features/maps/hooks/useOpenImagerySharp.ts#useOpenImagerySharp
  - says: The regional providers are national or state aerial surveys, such as swisstopo, IGN, NAIP, and the German Länder, and the global layer is Sentinel-2 cloudless.
    proof: src/features/maps/styles/satelliteSources.ts#SATELLITE_SOURCES
  - says: Each source's credit is shown on the map and in full on the licences screen.
    proof: src/features/maps/lib/mapSourceCredits.ts#MAP_SOURCE_CREDITS
---

在{{label navigation.settings}}的{{label settings.maps}}里，**{{label settings.defaultStyle}}** 决定地图画什么：浅色地图、深色地图、卫星影像，或者 **{{label settings.smartSatellite}}**。**{{label settings.customiseByActivity}}** 可以让某一种活动类型用和其他类型不同的样式，或者不同的 3D 设置。

{{walk settings-maps}}

## 每种样式画什么

浅色和深色是矢量地图：道路、水域和标注由手机根据图块绘制。{{label settings.satellite}}是航拍影像。**{{label settings.smartSatellite}}** 两者兼有：影像清晰的地方用影像，不清晰的地方用矢量地图。

## 为什么有些地方的影像清晰

没有哪一家提供商拥有全世界的清晰航拍。Veloq 会问好几家。

- **地区提供商**是各国或各州的航空测绘，比如瑞士的 swisstopo，法国的 IGN，美国的 NAIP，以及德国几个州和其他一些国家的测绘。每一家只负责自己范围框和缩放级别内的地面，应用会按一个顺序列出它们，两家重叠的地方，这个顺序决定谁画在上面。
- **全球图层**是 Sentinel-2 无云影像。它哪里都能回应，但缩放超过图块 14 级后就失去细节，近看是一片模糊。

一个图块会向覆盖那片地面的地区提供商索取。提供商的范围是盖在一个并不是矩形的国家上的矩形，所以靠近边境时，它可能回应一张它留作“这里没有影像”的图片。Veloq 认得这些图片，把它当作没有图块，然后去问下一家提供商。

## 智能做什么

{{diagram map-picks-satellite}}

智能就是“影像清晰才用影像”。手机在线，并且有地区提供商覆盖地图显示的地面时，就画影像。其他地方画备用地图，**{{label settings.smartFallback}}** 设置决定用哪一种：**{{label settings.smartFallbackTheme}}** 跟随应用的浅色或深色主题，你也可以固定为{{label settings.light}}或{{label settings.dark}}。只有某个选择是智能时，这个设置才会出现。

清晰度是针对地图显示的那片地面来判断的。活动的地图问的是它的路线。显示所有活动的地图只问一次，问的是它刚打开时看到的那片地面，并保留这个答案，所以你平移时样式不会在手指底下变来变去。

## 离线时的卫星

影像从不保存在手机上。离线时没有东西可画，所以设为卫星的地图会改画主题对应的矢量地图。你的选择不会被改动，网络恢复后影像就回来了。矢量地图是有保存的，所以由它来顶替，见[离线地图](../offline-maps/)。

## 署名

每个来源都要求署名。地图会为它正在画的来源显示一行简短的署名，许可页面里有每一条完整的署名和许可。
