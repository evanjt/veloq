---
title: 地图与图表
description: 地图是怎么绘制的，影像和图块来自哪里，以及区间和新路段的数据是怎么算出来的。
sidebar:
  order: 3
translatedFrom: dcbf7d6b7c2baa94c7cb124296aec4be53e59f0e
claims:
  - says: The heatmap, the map styles, 3D terrain and the offline tile limit are set under Maps in Settings, and the map's own layers menu switches the heatmap on a map.
    proof: src/features/settings/components/MapsSection.tsx#MapsSection
---

Veloq 里的地图是在手机上绘制的，用的是它保存的图块，加上一些它自己算出来的东西：用你自己的轨迹生成的热力图，从最适合你所在位置的来源取得的影像，以及用高程图块生成的地形。图表也是同样的思路，只是用在数字上。这些页面会说明每一样东西做什么，以及做不到时它会怎么办。

大部分内容你在设置的“地图”里更改。想了解背后的方法时，再看下面这些页面。

关于界面本身，也就是地图标签页和活动的地图，请看[活动与地图](../activities-and-the-map/)。

## 细节

- [热力图](advanced/the-heatmap/)
- [地图样式与卫星覆盖范围](advanced/map-styles-and-satellite/)
- [3D 地形](advanced/terrain-3d/)
- [离线地图](advanced/offline-maps/)
- [区间用时](advanced/time-in-zones/)
- [新路线](advanced/new-ground/)
