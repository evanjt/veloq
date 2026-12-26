---
title: 移除数据源
description: 移除一个数据源会停止什么，保留什么，以及它唯一会删除的东西。
sidebar:
  order: 6
translatedFrom: a22c3b9e0613afdae6a3437cc92ecb9dcf9d83c3
claims:
  - says: Removing a source disables its row and stamps it rather than deleting it, so adding it back is the same row, and it touches no row of any other table.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/library/sources.rs
  - says: The removal asks once, says every activity and figure it brought stays and still counts in sections, records and the heatmap, and then lists what stops, what is hidden, what is refused and how its activities are held.
    proof: src/features/settings/lib/sourceRemoval.ts#removalLines
  - says: The things that can stop are planned workouts, search, uploads, alerts, how you felt, and weather and other activity figures.
    proof: src/features/settings/lib/sourceRemoval.ts#stoppedWords
  - says: Recordings waiting to upload are refused when intervals.icu is removed.
    proof: src/features/settings/lib/sourceRemoval.ts
  - says: Removing the Garmin source deletes the Garmin key from the phone, and removing the intervals.icu OAuth source also ends Veloq's access at intervals.icu.
    proof: src/features/settings/lib/sourceRemoval.ts#withRemovalEffects
  - says: A removed source stays in the list with its activities kept, and adding it back goes through the add sheet.
    proof: src/i18n/locales/en-GB.json#removedKeeps
---

你可以随时移除某个数据源，一次一个。资料库在你的手机上，所以移除改变的是资料库今后还会收到什么，而不是它已有的内容。

## 保留什么

这个数据源带来的每一次活动和每个数值都会保留，仍然计入你的路段、纪录和热力图。移除 intervals.icu 不会把你的活动从手机上拿走，移除 Garmin 也不会把你的 Garmin 活动拿走。

## 确认时会告诉你什么

{{gallery source-detail intervals}}

数据源的页面上有一行 **{{label sources.remove}}**，用来移除它。它只问一次，并针对这个数据源列出：

- 会停止什么：计划训练、搜索、上传、提醒、你的感受，以及天气和其他活动数据，前提是它们只来自这个数据源
- 从今天起的计划训练，在你重新添加 intervals.icu 之前会被隐藏。已经过去的日子会保留当时的计划
- 等待上传的录制，会被拒绝
- 有多少活动另一个数据源也有，又有多少不在任何其他数据源里、会留在手机上
- 它提供的个人资料信息和阈值，这是唯一会被删除的东西

移除 Garmin 还会从手机上删除密钥。密钥在 Garmin 那边仍然有效，直到你在那里删除它。移除 intervals.icu 的 OAuth 登录，还会终止 Veloq 在 intervals.icu 的访问权限，这会让使用该账号的其他手机退出登录。如果连不上 intervals.icu 去终止它，Veloq 会告诉你，你可以在 intervals.icu 的设置里移除这个访问权限。

## 重新添加

被移除的数据源会留在列表里，标记为已移除，它的活动仍然保留。选择它会打开添加面板，再次添加会沿用同一行。Garmin 需要新的密钥。

## 健康存储

移除 Health Connect 或 Apple Health 会保留它们的训练。相比之下，在健康应用里删除一次训练，会把它从 Veloq 里移除，除非你已经在它上面添加过内容。

用数据线连接的手表不是你添加或移除的数据源。要停用它，在实验性功能页面关闭 **{{label experimental.usbWatch.title}}**，它带来的内容会保留，和任何文件一样。见[用数据线连接的 Garmin 手表](../garmin-watch-cable/)。

想了解每个数据源能给你什么，见 [intervals.icu](../intervals-icu/)、[Garmin](../garmin/)、[文件](../files-and-whole-exports/)、[Apple Health](../apple-health/) 和 [Health Connect](../health-connect/)。
