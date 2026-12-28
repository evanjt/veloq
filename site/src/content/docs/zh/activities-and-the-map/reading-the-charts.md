---
title: 读懂图表
description: 每种数据流一条分道、跟着手指走的标记、分段表和区间。
sidebar:
  order: 5
translatedFrom: cd8c0008116be974bcce6e2c148d9c68bbe87d90
claims:
  - says: The charts are one lane per stream stacked on one axis, each at its own scale with its own average line.
    proof: src/features/activity/components/ActivityChartsSection.tsx
  - says: A lane appears only when the activity has the stream, and speed or pace shows, never both.
    proof: src/features/activity/lib/chartConfig.ts
  - says: At least one lane stays on, and the choice is kept for every activity.
    proof: src/features/activity/components/ActivityChartsSection.tsx
  - says: Dragging sideways along a chart moves a marker on the map with no hold, and up and down still scrolls.
    proof: src/shared/charts/useChartGestures.ts
  - says: The intervals or laps table is open and tapping a row marks its range on the map.
    proof: src/features/activity/components/IntervalsTable.tsx
  - says: One row previews the time in each zone and opens a full zones page.
    proof: src/features/activity/components/ActivityChartsSection.tsx
  - says: Samples under the sport's auto-pause speed count as stopped and are left out of the pace line and its average.
    proof: src/features/activity/lib/chartConfig.ts
  - says: The weather lanes show the air temperature, feels-like, wind and gust intervals.icu holds for the activity, and Veloq asks no weather service.
    proof: src/features/activity/lib/chartConfig.ts
---

图表是活动的第一个标签。活动有的每种数据流各占一条分道，所有分道叠放在同一条共用的坐标轴上，你可以顺着页面一路看下去：海拔分道里的那段爬坡，下面攀升的心率。

## 分道

用小标签来开关分道：

| 小标签 | 显示 |
|---|---|
| Power | 瓦数 |
| HR | 心率 |
| Cad | 步频，步行和跑步时为每分钟步数 |
| Speed | 除按配速显示的运动之外的所有运动 |
| Pace | 跑步和步行，以及游泳每 100 m 或 100 yd | <!-- figure: the swim pace unit in activity/lib/chartConfig.ts -->
| GAP | 坡度修正配速，来自 intervals.icu |
| Elev | 海拔 |
| Grade | 平滑后的坡度 |
| W'bal | W' 平衡，来自 intervals.icu |
| Temp | 设备记录的温度 |
| {{label chartTypes.airTemp}} | 气温 |
| {{label chartTypes.feels}} | 体感温度 |
| {{label chartTypes.wind}} | 风速，拖到的那个点还会显示风的方位 |
| {{label chartTypes.gust}} | 阵风速度 |

这四条天气曲线是 intervals.icu 为这次活动保存的天气，所以没有天气的活动就没有这类标签。Veloq 不向任何天气服务查询。每条曲线的标题末尾写着它的来源，这样设备的温度和天气的温度就不会混淆。

只有活动有对应的数据流时才会有小标签，所以游泳没有 Power 标签，速度和配速也永远不会同时出现。坡度修正配速和 W' 平衡来自 intervals.icu，所以来自文件、录制或健康数据库的活动两者都没有。

第一次打开时，能测功率的运动显示功率，游泳显示配速，其余显示心率。至少会保留一条分道，你的选择会应用到每一次活动。加的分道越多，每条分道就越矮，这样才能全部放下。

每条分道会画出自己的平均线。速度和配速是距离除以移动时间的平均值，比该运动自动暂停速度还慢的一段会算作停止：它不计入配速线和平均值。

横轴可以是距离或时间。

## 跟着一个点走

把手指放在图表上，向两侧拖动。地图上会有一个标记跟着走。不需要先长按。上下拖动仍然是滚动页面。轻点一下会固定一个点。

当一次较长的活动采样点比图表的像素还多时，每个像素会保留它的第一个、最低、最高和最后一个值，所以冲刺的尖峰不会被抹平。

图表可以全屏，手机会因此转为横屏。**显示数据**会把同一张图表变成表格，屏幕阅读器读的也是它。

{{walk activity-charts}}

## 分段与分圈

分道下面是一张表，标题是“分段”还是“分圈”取决于里面是什么，每一项都有距离、时间、速度或配速、心率和功率。表上方的小标签给出各区间的数量和总时间。点一行，它的范围就会标在地图上，再点一次取消。这张表是展开的，不会折叠起来。

## 区间

一行预览你在各区间的用时。点它可以打开完整页面。

{{walk activity-zones}} 区间的边界从哪里来，以及恰好落在边界上的心率为什么那样归类，参见[区间用时](../../maps-and-charts/advanced/time-in-zones/)。
