---
title: Connect 导览
description: Connect 页面的框架、其中的各个页面、它能做而手机做不到的事，以及哪些只在手机上。
sidebar:
  order: 3
translatedFrom: e7b334b6e7a66e6e94c3c5b063193a0b09a239fe
claims:
  - says: The sidebar groups the pages as Training, Analysis and Strength, with Library and Settings at the foot.
    proof: web/connect/pages.ts
  - says: Every page, filter and selection has its own address, so Back, bookmarks and copied links work.
    proof: web/connect/router.ts
  - says: Saved views are kept on the phone, so every linked browser sees them.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/saved_views.rs
  - says: The page keeps a copy that anyone who can use that browser can read, and draws pages it already holds without the phone, dated as of the last sync.
    proof: web/connect/copy.ts
  - says: Every edit offers undo in a toast.
    proof: web/connect/ui/Toast.tsx
  - says: Maps, Summary card, Notifications and Backup show on the computer and do not change there.
    proof: web/connect/settings.ts
  - says: Each chart can be viewed as a table, saved as a CSV or saved as an image.
    proof: web/connect/charts/ChartToolbar.tsx
---

Connect 就是宽屏版的 Veloq，读取的是你手机上的资料库。本页是它的地图。如果你还没关联过电脑，请先看[关联电脑](../linking-a-computer/)。

{{walk connect-frame}}

## 框架

左边是分组的侧边栏。**训练**包含活动、日历、地图、路线和路段。**分析**包含体能、训练量、曲线、区间、时段对比、探索和洞察。**力量**包含力量、动作和训练。资料库和设置在最底部，只有手机正在录制时，顶栏才会出现“实时训练”。

顶部有搜索、连接状态标签，以及一个账户菜单，里面有语言、主题、文字大小、副本开关，还有一个用来关闭单键快捷键的开关。按 `Ctrl K`（Mac 上是 `⌘ K`）打开命令面板，按 `?` 查看按键。每个页面也有自己的短键，列在[键盘快捷键](../advanced/keyboard-shortcuts/)里。

每个页面、筛选和选择都写在地址里，所以“后退”管用，书签会带你回到同一张筛选过的表，复制的链接也能在另一个已关联的浏览器里打开同样的视图。

## 宽屏多出了什么

- **活动**是一张包含所有活动的表，可以按运动、距离、时间等筛选，列可以自选、可调宽，还有合计，也能按标签分组。选中若干行，可以对比、加标签、从热力图中隐藏或导出。
- **比较**把两个或更多的活动、路段或练习放在同一组坐标轴上。
- **体能、训练量、曲线、区间和时段对比**可以选日期范围，画得比手机上大得多。“时段对比”把两个范围并排放在一起。
- **探索**可以把任意一个数字对另一个数字作图，并拟合一条线。[分析页面](../advanced/the-analysis-pages/)讲了具体做法。
- **路段**和**路线**有列表和编辑功能。路段页面的历史放在 {{label connectPage.sections.history}} 标签下，路线页面的末尾也有自己的历史，一次翻一页。已经消失的路段仍会显示它的历史，活动里的变更链接会在对应的那一条打开它。[检测实验室](../advanced/the-detection-lab/)可以在地图上先试路段设置，满意了再保留。
- **训练**让你用键盘创建保存好的力量训练。

你保存的视图存在手机上，所以每个已关联的浏览器都能看到。

## 把图表和表格存成文件

每张图表都有一个菜单，可以按表格查看、保存 CSV 或保存为图片。表格保存的是你看得到的那些列。

## 做出修改

在这里做的修改其实是在手机上完成的。能撤销的修改，提示条会提供撤销，`Ctrl Z` 可以撤销最近一次。修改需要手机在场：如果 Veloq 没有打开并在前台，页面会这么告诉你，然后等着。读取则不需要手机。

## 后台任务

资料库列出手机运行的每一个任务，按分组排列。每一行显示任务的状态、它在等什么，以及上一次运行。用编辑权限关联的电脑，还会得到手机为该任务提供的按钮，比如暂停和立即运行。取消备份或路段运行时，会像手机一样先询问。只读关联的电脑只能看到列表，没有按钮。

## 只留在手机上的部分

有些设置在这里只能看，要在手机上改：地图、摘要卡片和通知，备份页面也只做报告。传感器、录制、你的账户、备份与恢复，以及清除缓存，都只能在手机上操作。无论在这里还是在手机上（调试面板除外），都没有办法删除单个活动。现有的选项是：从热力图中隐藏它、把它排除出某条路线，或者删除整个资料库。

## 不带手机也能用

开启副本后，已经保存的页面不需要手机就能打开，并标有“截至”和时间。没保存的页面会提示需要你的手机。如何关闭副本，见[关联电脑](../linking-a-computer/)。
