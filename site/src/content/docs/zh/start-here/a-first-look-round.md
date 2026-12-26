---
title: 初次浏览
description: 五个标签页、每页上有什么，以及设置在哪里。
sidebar:
  order: 4
translatedFrom: fa62281cde224fa213e0a92ddd859caffb8d1345
claims:
  - says: The app has five tabs, Feed, Map, Fitness, Insights and Settings.
    proof: src/shared/ui/BottomTabBar.tsx
  - says: The feed lists activities newest first and can be searched by name and filtered.
    proof: src/features/home/components/FeedScreen.tsx
  - says: The map shows every activity on one map.
    proof: src/features/maps/screens/MapScreen.tsx
  - says: The Fitness tab has four pages, Fitness, Calendar, Performance and Trends.
    proof: src/features/fitness/screens/FitnessScreen.tsx
  - says: With no intervals.icu and no wellness source, the Fitness tab opens on Calendar.
    proof: src/shared/app/fitnessEntry.ts
  - says: Insights cards are chosen by rules on the phone.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/insights/rank.rs#rank
  - says: Settings groups its rows under Appearance, Data and recording, and Library and backup, with the app tour under About.
    proof: src/features/settings/screens/SettingsTabScreen.tsx
---

不管你从哪条路进来，落脚的都是底部同样的五个标签页。下面说说每页上有什么。你不需要向导，但看一眼能少点几下。

## {{label navigation.feed}}

{{walk tab-feed}}

你的活动按时间从新到旧排列，每项是一张卡片，上面有地图、距离、时间，以及一条显示你在各区间用时的条形图。下拉可以同步，在搜索框里输入可按名称查找，打开筛选可按日期、距离、时长、运动类型或标签缩小范围。点卡片打开活动，长按会出现菜单。

## {{label navigation.map}}

{{walk tab-map}}

所有活动都在同一张地图上。点靠得近时会聚合，放大后会画出轨迹。热力图就在这张地图里，Veloq 找到路段之后，路段也会在这里出现。详见[地图与图表](../../maps-and-charts/)。

## {{label navigation.fitness}}

{{walk tab-fitness}}

四个可以左右滑动切换的页面：**体能**（体能和疲劳随时间的变化）、**日历**、**表现**（你在各个时长上的最佳成绩）和**趋势**。详见[体能科学](../../fitness/)。既没有 intervals.icu 账号、也没有健康数据来源的资料库，会打开**日历**，它两样都不需要。

## {{label navigation.insights}}

{{walk tab-insights}}

一份值得一看的简短清单，由手机上运行的规则挑选：某个路段上的新纪录、体能里程碑、本周与上周的对比。这里还有你的路线和路段列表。详见[路线与路段](../../routes-and-sections/)。

## {{label navigation.settings}}

{{walk tab-settings}}

各行按用途分组：**{{label settings.groupShows}}**、**{{label settings.groupCollects}}** 和 **{{label settings.groupKeeps}}**，最后一组包含路线与路段、备份、已关联的电脑和导入。你的账号是第一行。靠近底部，**{{label settings.appTour}}** 会重播应用的简短导览，**{{label settings.releaseNotes}}** 会显示有哪些更新。

## 接下来去哪里

- 选一个你常骑或常跑的路段，打开它的页面。
- 趁还没出问题，先开启[备份](../../data/)。
- 想添加来源时，回到[进入方式](../ways-in/)。
