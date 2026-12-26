---
title: 编辑活动
description: 修改名称、运动类型和强度，添加标签、导出、从热力图中隐藏，以及哪些内容只留在你的手机上。
sidebar:
  order: 6
translatedFrom: f172cea0b198402b0cb215bc0fb1505812fb0bcc
claims:
  - says: Edit details changes the name, sport, description and effort, and the changes stay on the phone and are never sent to the source.
    proof: src/features/activity/lib/activityEdit.ts
  - says: The edit sheet shows the day the activity was last edited, and lists each edit with what it was and who made it.
    proof: src/features/activity/screens/ActivityEditSheet.tsx
  - says: A name takes up to 200 characters and a description up to 10,000.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/activity/edits.rs
  - says: A label takes up to 40 characters, an activity carries up to 20, and case does not matter.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/activity/labels.rs
  - says: GPX needs a track, FIT needs a track, recorded samples or strength sets, and JSON and CSV need strength sets.
    proof: src/features/activity/lib/activityExportAvailability.ts
  - says: Hiding an activity from the heatmap leaves it in lists, totals and sections.
    proof: src/features/activity/components/ActivityOverflowMenu.tsx
  - says: There is no way to delete a single activity on the phone outside Debug mode.
    proof: src/features/activity/components/ActivityOverflowMenu.tsx
---

这里的一切都从活动的**更多选项**菜单开始。菜单里有编辑、标签、导出、创建路段、从热力图中隐藏，以及在 intervals.icu 给活动命名过时，指向它在 intervals.icu 上的链接。

{{walk activity-more-options}}

## 编辑详情

可以修改名称、运动类型、描述和强度（1 到 10）。名称最长 200 个字符，描述最长 10,000 个字符。

你的修改只保存在这部手机上。它们会在同步后保留，也绝不会回传给来源。你没改动的字段会继续跟随来源，所以在 intervals.icu 上重命名，仍会传到一个你没动过名称的活动上。**恢复原样**会撤销你的编辑。

面板会显示你上次修改这项活动的日期。由配对的力量组定下的运动类型会标上**由配对设定**，让你看得出那不是你的选择。表单下方的**更改**按条列出每次修改，写明改了什么、是谁改的：你、已关联的电脑，或者一次配对。

{{walk activity-edit}}

## 标签

输入一个标签，或选择资料库里已有的。标签属于你，保存在这部手机上，并会作为小标签出现在动态的筛选里。一个标签最长 40 个字符，一次活动最多带 20 个，不区分大小写。intervals.icu 的标签不会被读入为标签。

{{walk activity-labels}}

要在整个资料库里重命名或移除标签，只能通过 Veloq Connect，也就是从电脑上进入的页面。参见 [Connect](../../connect/)。

## 导出

活动可以保存为：

| 格式 | 需要 |
|---|---|
| GPX | 轨迹 |
| FIT | 轨迹、已录制的采样，或力量训练组 |
| JSON、CSV | 力量训练组 |

活动生成不了的格式会置灰，旁边写明原因。

{{walk activity-export}}

## 创建路段

**创建路段**会把活动放到地图上：点一下路段的起点，再点一下终点，然后保存。参见[路线与路段](../../routes-and-sections/)。

## 从热力图中隐藏

把活动从热力图中隐藏后，它仍会留在你的列表、总计和路段里，只是不再出现在发光的热力图上。“设置”里的“地图”会列出你隐藏过的活动，每项都有一个按钮可以重新显示。

{{walk settings-maps}}

## 删除

应用里没有单独删除某一次活动的功能，通过已关联的电脑也不行。能做的是把某次活动从热力图中隐藏、把它排除在某条路线之外，以及删除整个资料库。参见[删除](../../backup-and-privacy/deleting/)。
