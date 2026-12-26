---
title: 自定义页面
description: 每个页面显示哪些模块、以什么顺序，以及如何修改。
sidebar:
  order: 8
translatedFrom: f471fc9df6c14534e9c8b25cebe0ed82408382d9
claims:
  - says: Edit screens turns blocks on or off and moves them up or down, and Done saves, Cancel leaves and Reset to default restores.
    proof: src/features/settings/screens/EditLayoutSheet.tsx
  - says: The screens that can be edited are section, route, fitness, activity, the feed card and insights.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/screen_layout.rs
  - says: On the activity screen the charts are always shown, and zones and stat cards can be switched on or off but their order does not change.
    proof: src/features/activity/components/ActivityChartsSection.tsx
  - says: On the feed card the duration is always shown.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/screen_layout.rs
---

不是每个人都想要同一个页面。游泳的人用不着功率分道，跑步的人也不需要在每张动态卡片上看到步频。大多数页面都可以让你选择显示什么。

## 编辑页面

打开“设置”，然后点 **{{label layout.editScreens}}**。选一个页面，然后打开或关闭它的模块，并上下移动它们。**{{label common.done}}** 保存，**{{label common.cancel}}** 保持原样，**{{label layout.reset}}** 恢复默认。

{{walk settings-edit-screens}}

{{walk tab-settings}}

你也可以从页面本身进入：动态卡片的长按菜单，图表底部一条说明有多少模块被隐藏的提示，以及路段、路线和体能页面，也各有入口。

可以编辑的内容：

- **路段**和**路线**页面：它们的模块。路段的表现模块始终显示。
- **体能**：它的模块。
- **活动**：图表始终显示。区间和统计卡片可以开关，但顺序不变。十三条图表分道默认关闭，直到你选择开启，它们的顺序可以调整。
- **动态卡片**：距离、时长和爬升。时长始终显示。
- **洞察**：显示哪些类别。可以隐藏，但不能重新排序。

带有运动类型的类别（纪录、趋势、路线、效率趋势、过期纪录和路段变化），会打开一个带“运动”部分的页面。你的资料库里每个运动大类各有一个开关，开始时全部打开。关掉某个大类，就会把它的条目从该类别以及洞察小组件中去掉。只有一个大类的资料库不会显示开关。

## 摘要卡片

动态顶部的卡片有自己的页面：**{{label settings.summaryCard}}**：是否显示它，是否显示它的迷你曲线，以及它带哪些数字。参见[动态](../the-feed/)。
