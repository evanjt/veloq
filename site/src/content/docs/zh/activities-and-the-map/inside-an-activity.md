---
title: 活动内部
description: 面板背后的地图、上面的标签、统计卡片，以及每个数字从哪里来。
sidebar:
  order: 4
translatedFrom: bae1423468555cf1ca8e32ba2f0eafc8fb8966eb
claims:
  - says: An activity opens as a map with a sheet that rests at Peek, Half or Full, and as one plain page when it has no track.
    proof: src/features/activity/components/ActivityDetailScreenContent.tsx
  - says: The tabs are Charts always, Exercises for strength, Lengths for pool swims, and Route and Sections for activities with GPS when route matching is on.
    proof: src/features/activity/components/ActivityDetailCard.tsx
  - says: Map layers on an activity holds the style, 3D, colour by gradient, and the heatmap, sections and routes around it.
    proof: src/features/maps/components/DetailMapLayers.tsx
  - says: Colour by gradient uses steps at 2, 5 and 10 percent, not a smooth ramp.
    proof: src/features/maps/lib/divergingStep.ts
  - says: The overflow menu in the header holds Edit this screen once the charts have blocks to arrange, as the section, route and fitness screens do.
    proof: src/features/activity/components/ActivityOverflowMenu.tsx
  - says: The stat cards are load, power, heart rate, cadence, speed, new ground, energy and conditions, and a card whose stream is already drawn as a lane is left out.
    proof: src/features/activity/lib/statListLayout.ts
  - says: When critical speed moves, the pace card of that run or swim gives the step, as the power card does for an eFTP step.
    proof: src/features/activity/components/stats/useActivityStats.ts
  - says: The sections tab marks a section on the map on the first tap and opens it on the second.
    proof: src/features/activity/components/ActivitySectionsSection.tsx
  - says: A Where it is row at the foot of the first tab names the places that hold the activity, or the one that needs a look, and opens a list of every place with its status, what it gave and what can be done there.
    proof: src/features/activity/components/ActivityPlaces.tsx
  - says: intervals.icu reads as checked on the day its whole list last named the activity, uploaded on the day it read an upload back, and no longer there from the day the activity left its list.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/screens/places.rs#activity_places
  - says: Under the places the list shows a Changes group of what Veloq recorded about the activity, a day's repeats of one figure folded into the first value before and the last after, and says none have been recorded when it holds none.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/screens/places.rs#changes_read
  - says: When the activity produced a notification, the charts tab shows, under the stat cards, the notification as it was sent and the figures it was judged on.
    proof: src/features/activity/components/ActivityNotificationClaim.tsx#ActivityNotificationClaim
  - says: An activity recorded from a followed plan shows, on its charts tab, one row a step with what it planned and what was done, its time and the plain average in each target's measure, and a step after the end reads Not reached. An activity that kept no step log lists its paired entry's planned steps on their own, and its laps are never lined up with them.
    proof: src/features/activity/components/ActivityPlanSteps.tsx#ActivityPlanSteps
  - says: The Conditions card's temperature is the weather intervals.icu holds for the activity when it has one, and a device sensor reading names the device sensor instead.
    proof: src/features/activity/components/stats/useActivityStats.ts
  - says: The Conditions card's details list the range, strongest gust and direction from the weather series intervals.icu holds, each only when that series is held.
    proof: src/features/activity/components/stats/useActivityStats.ts
---

在动态里点一张卡片，活动就打开了。

{{walk tab-feed}}

## 地图与面板

轨迹画在地图上，上面盖着一块面板。面板有三种停靠高度：**{{label maps.sheetStop.peek}}**、半屏和全屏，这样你既能读数字，又能看到自己当时在哪里。在三者之间拖动即可。没有轨迹的活动，比如力量训练或骑行台训练，就是单独的一页。

{{walk activity-sheet}}

在平板上，或窗口足够宽时，面板会放在地图旁边，而不是盖在上面。

标题栏里的三个点收着这项活动的各种操作。图表有可编排的块之后，**{{label layout.editTitle}}** 会打开图表、统计卡片和区间的编辑器。参见[让屏幕为你所用](../making-the-screens-yours/)。

## 地图上的按钮

**{{label maps.layers}}** 里是地图要画的内容：

- 地图样式：浅色、深色或卫星；
- 3D 地形；
- **{{label maps.colorByGradient}}**，在活动有海拔数据时可用。它按级别给轨迹着色：平路到 2%，然后是 2% 到 5%、5% 到 10% 和 10% 以上，下坡用冷色，上坡用暖色； <!-- figure: the step edges in maps/lib/divergingStep.ts -->
- 这次活动周围的**热力图**、**路段**和**路线**。三者起初都是关闭的，Veloq 会分别记住你在活动、路段和路线地图上的选择。

{{walk activity-layers}}

旁边有一个全屏查看地图的按钮，以及一个在你旋转或倾斜地图时才出现的指南针。在地图上点一个路段或匹配的路线，它对应的标签就会打开，面板也会从最低高度升起。

不管你离开活动时用的是什么样式、3D 还是视角，都会为这次活动保留下来。移动视角后退出 3D，动态里的图片会按它重新绘制，并提供撤销。

## 标签

- **{{label activityDetail.tabs.charts}}** 始终都有。参见[读懂图表](../reading-the-charts/)。
- **练习**是力量训练的第一个标签。
- **泳道长度**用于泳池游泳：按泳姿和每一个泳道长度列出的表格。
- **{{label activityDetail.tabs.route}}** 会把这次活动与你在同一路线上的其他活动作比较，或者告诉你还没有匹配。它下面的 **{{label routeHistory.changesTitle}}** 列出每一次涉及这次活动的路线变化，比如加入某条路线，或它所依据的路线发生移动，并附上加入时的匹配结果。已经合并消失的路线，仍会列出它的变化。点一条，就会在那条路线的历史里打开它。
- **{{label activityDetail.tabs.sections}}** 为活动经过的每个路段各有一张卡片，每张都带一个小图，画出你的用时。最上面一行统计纪录数、更快和更慢，然后说明有多少路段发生了变化，或没有变化，或仍在检查。点一次卡片，把它标在地图上，再点一次打开它。把一张卡片滑开，可以把它从这次活动中移除，并提供撤销。当某个路段的线被重新划分，或它的纪录在这次活动前后发生了变动时，卡片会在图下用一行字说明。点这一行，就会在对应的条目处打开该路段的历史。卡片下方，**{{label sectionHistory.changesTitle}}** 保存着上面没有卡片的变化，比如后来消失的路段，并附上原因和纪录。它只会说明活动发生在变化前后的什么位置，绝不会说是这次活动造成了变化。

路线和路段标签只出现在有 GPS 的活动上，并且需要开启路线匹配。参见[路线与路段](../../routes-and-sections/)。

## 为什么你收到了通知

产生过通知的活动，会在图表标签的统计卡片下面显示 **{{label activity.notificationClaim.title}}**。里面是当时发出的通知原文，以及判断所依据的数字：你在某个路段上的用时和要超越的用时，或者阈值阶段的瓦数。如果发通知时路线匹配还没有确定，它会如实说明。没有产生通知的活动则什么都不显示。

## 它所遵循的计划

录制时遵循了某个计划的活动，会在图表标签上显示 **{{label activityDetail.planSteps.title}}**，按计划的顺序每一步一行。**{{label activityDetail.planSteps.planned}}** 是这一步的时间或距离，以及计划所写的目标。**{{label activityDetail.planSteps.done}}** 是这一步持续了多久，以及数据流在目标所用度量下的平均值：瓦特、心率或配速。录制中没有走到的步骤，会写 **{{label activityDetail.planSteps.notReached}}**。这里不打分、不打勾，也不上色。

只有按步骤执行的录制，才知道每一步在哪里。其他带有分步计划条目的活动，会另外显示第二份 **{{label activityDetail.planSteps.title}}** 列表，只列出该条目计划的各步，附上每一步的时间或距离，它的分圈仍留在自己的列表里。没有任何一行把某一步和某一圈连起来，即使两边数量碰巧相同。

## 统计卡片

图表下方是训练负荷、功率、心率、步频、速度或配速、新地带、能量和环境的卡片。活动有某项数据时才会出现对应的卡片，如果它的数据流已经是图表里的一条分道，这张卡片就会省略。点一张卡片可以打开它背后的面板：最大值、与它并列的数字，对于心率，还有当天的静息心率和心率变异性。

使你的临界速度发生变化的跑步或游泳，会在它的配速卡片上显示这一步变化，取代最大值：**{{label statsScreen.criticalSpeed}}**、它达到的配速，以及配速变化的秒数。骑行活动的 eFTP 变化也以同样方式显示在它的功率卡片上。如果某一步变化后显示的配速没有改变，就不显示。下降则如实显示。

其中有几张会说明数据的来源：

- **需要 intervals.icu** 出现在心率恢复、压力或天气本该出现的位置，用于 intervals.icu 没有提供数据的活动。
- **新地带**是你经过的地图方格中，之前任何活动都没到过的比例。参见[新地带](../../maps-and-charts/advanced/new-ground/)。
- **{{label activity.stats.conditions}}** 给出的温度来自 intervals.icu 为这次活动保存的天气，卡片上会注明 intervals.icu。详情列出温度和体感温度的范围、风的范围、最大阵风和风吹来的方向，即 {{label activity.stats.temperatureRange}}、{{label activity.stats.feelsLikeRange}}、{{label activity.stats.windRange}}、{{label activity.stats.strongestGust}} 和 {{label activity.stats.windFrom}}，读自 intervals.icu 保存的天气数据序列，只有存有该序列时才会出现对应的一行。传感器读数则来自你的设备，卡片上标为 **{{label activity.stats.deviceSensor}}**。

## 它在哪里

在第一个标签的底部，也就是图表，或力量训练的练习列表的底部，有一行：**{{label activity.places.title}}**。它会写出 **{{label activity.places.thisPhone}}** 以及保存了这次活动的每个服务，或者唯一值得留意的一项，比如 **{{label activity.places.status.notUploaded}}**。

{{walk activity-places-row}}

点一下就能看到完整的情况。

{{walk activity-places-sheet}}

列表里每个位置占一行，每个位置只声明 Veloq 实际看到的内容：

- **{{label activity.places.onThisPhone}}** 是你的资料库。它会说明原始文件何时保留，以及活动是否由 Veloq 自己录制。
- **intervals.icu**：在它的完整列表最近一次包含这次活动的那天，显示为已核对；在读回上传结果的那天，显示为已上传；从 Veloq 发现它不在列表里的那天起，显示为已不在。另一个账号下的副本，说明不了现在的情况。
- **Garmin** 以 Veloq 读取它的那一天为准。intervals.icu 从 Garmin 获得的活动会写明来自 Garmin，但这和今天还在 Garmin 里并不是一回事。
- **{{label activity.places.watch.name}}** 是用数据线连接的 Garmin 手表，以 Veloq 读取它的那一天为准，接着线时则是现在。见[用数据线连接的 Garmin 手表](../../sources/garmin-watch-cable/)。
- **Health Connect**、**Apple Health** 和 **{{label activity.places.files}}** 会说明读取的时间。

每个位置下面是它提供的内容，比如地图、图表、分圈或训练组。什么都没提供的位置，就不会记上任何功劳，所以只有记录了某个来源时，才会写出心率。

每个位置的下方，**{{label activity.places.changes.title}}** 按从新到旧列出 Veloq 注意到的变化，每条附有日期和原因。数字变动时，会显示旧值和新值，并说明是 intervals.icu 发来了新值、Veloq 重新测量了，还是并入的文件给出了更完整的记录。活动离开的来源，会说明活动为什么留了下来。同一天内对同一个数字的多次变动，合并成一行。没有记录时，这一组写着 **{{label activity.places.changes.none}}**，这并不是说从来没有变过。

在这个列表里，你可以在 intervals.icu 上打开这次活动，上传或重试 Veloq 录制的活动，连接 Garmin，或者解除一次力量训练的配对。Veloq 保留了原始文件的任何活动，包括导入的，也都可以上传到 intervals.icu，在 intervals.icu 不再有它之后还可以再上传一次。你点了才会上传。

如果活动有一部分无法读取，会有提示说明是哪一部分：轨迹还是数据流。

## 打不开的活动

已被移除的活动会打开一个页面，显示它的名称、运动类型、日期和距离，以及它消失的日期。如果知道原因，页面会说明：它已从 intervals.icu 中消失，它在来源的健康数据库里被删除，或者你在 Veloq 里把它移除了。这里没有重试，因为已经没有东西可以下载了。

如果某次活动保存的详细信息已损坏，又没有副本可用来重建，页面会如实说明，并附上 Veloq 发现问题的日期。Veloq 会先尝试它的各个副本，所以只有副本都用尽后，你才会看到这个提示。
