---
title: 实验性功能
description: 开关后面六个尚未完成的功能，各自加了什么，以及打开一个意味着什么。
sidebar:
  order: 5
translatedFrom: 01bbb700dc768af28b0806d43d7130813b44f52c
claims:
  - says: There are six experimental features, each off until turned on, and no switch turns them all on.
    proof: src/features/settings/lib/experimentalFeatures.ts#EXPERIMENTAL_FEATURES
  - says: A surface that belongs to a feature shows only while that feature is explicitly on.
    proof: src/features/settings/lib/experimental.ts#isExperimentalOn
  - says: The experimental page sits in the Developer group of Settings.
    proof: src/features/settings/components/DeveloperSection.tsx#DeveloperSection
  - says: Section correlations is a card on section pages, and its list chip needs a source that serves wellness.
    proof: src/features/routes/hooks/useWellnessLinksShown.ts#useWellnessLinksShown
  - says: Check Garmin in the background is a switch of its own, and the background check reads it.
    proof: modules/veloqrs/rust/veloqrs/src/push/garmin_check.rs#EXPERIMENTAL_FEATURE
  - says: The same switch lets Veloq send a Garmin watch the sections it is owed while Veloq is closed, and only to a watch that has taken sections before.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/watch_sections.rs#owed_watches
  - says: Climbing bests is a section of the best efforts screen.
    proof: src/features/fitness/screens/BestEffortsScreen.tsx#ClimbingSection
  - says: Update activities from Garmin gates the swap, the stub update, the automatic swap and the upload of originals that change intervals.icu's copy.
    proof: src/features/settings/lib/experimental.ts#garminAccountShown
  - says: Read a watch over USB reads activities from a Garmin watch on a cable, on Android only, and never writes to the watch.
    proof: src/features/settings/components/WatchImportPage.tsx
  - says: Grade adjusted draws both directions of a running section or route on one plot.
    proof: src/features/routes/components/section/PerformanceChartPanel.tsx
---

Veloq 里有六个功能还是预览版。它们默认关闭，关闭时看不到，每一个都由自己的开关打开。这一页是唯一描述它们的地方，其他页面都不提它们，只链接到这里。

打开设置底部 **{{label about.developer}}** 组里的 **{{label experimental.title}}**。这一行会显示已经打开了几个。

页面顶部有一条说明：{{label experimental.previewNote}} 每个开关只管它自己的那个功能，没有总开关。

## 开关后面有什么

### {{label experimental.sectionCorrelations.title}}

{{label experimental.sectionCorrelations.blurb}} 打开后，路段页面会多一张卡片，把睡眠、静息心率之类的健康读数，和你在这段路段上的速度放在一起看，路段列表里也会多一个标签。这个标签需要有一个提供健康数据的数据源。

### {{label experimental.garminUpdate.title}}

{{label experimental.garminUpdate.blurb}} 有四件事会改动**你的 intervals.icu 账号**，所以放在这个开关后面：把副本换成 Garmin 的文件、更新占位活动、自动替换，以及上传原始文件。Garmin 连接本身，包括登录和拉取，不在这个开关后面。只有演示资料库会把 Garmin 的界面放在开关后面，因为演示里没有 Garmin 可连。开关打开后，自动替换会在后台任务里显示为 **{{label backgroundJobs.jobTitle.garminSwap}}**，带有暂停、继续和立即运行。

### {{label experimental.garminBackgroundCheck.title}}

{{label experimental.garminBackgroundCheck.blurb}} 它默认关闭，打开之前不会运行。没有 Garmin 密钥时，检查会这么说，也不会向 Garmin 请求任何东西。

同一个开关还会在 Veloq 关闭时，让你手表上的路段保持最新。比如你周二跑步创下了一个最好成绩，之后一直没打开 Veloq，只要这次跑步存好了，手机就会把新的最好成绩发给你 Garmin 上的 Veloq 界面，让你去追。它只会发给已经从 Veloq 界面取过路段的手表，不会弹任何通知，手表够不着时会稍后再试。

### {{label experimental.climbingBests.title}}

{{label experimental.climbingBests.blurb}} 它会在最佳成绩界面里加一个爬升部分，给会爬升的运动用。

### {{label experimental.gradeAdjusted.title}}（{{label experimental.beta}}）

{{label experimental.gradeAdjusted.blurb}} 跑步路段或路线的图表会多一个视图，把两个方向画在同一张图上，用平路等效配速表示。

### {{label experimental.usbWatch.title}}

{{label experimental.usbWatch.blurb}} 接上 Garmin 手表后，手表界面会列出资料库里没有的活动，随时可以读取。它有自己的页面：[用数据线连接的 Garmin 手表](../../../sources/garmin-watch-cable/)。

## 打开一个意味着什么

页面上的说明写着，打开一个功能，就表示你接受它的数据可能在以后的更新里被清掉，因为这些都是预览版。每一行都有一个链接 {{label experimental.open}}，指向这个功能显示的地方。路段相关性和坡度修正指向你资料库里的一个示例路段，资料库里暂时没有能展示这个功能的内容时，这一行会这么说。其他功能指向 Garmin 界面（两个 Garmin 功能都打开它）和最佳成绩界面。 手表功能没有链接，因为它的界面只在手表接着线时才显示。

## 调试模式

调试模式不是实验性功能。它会在活动、路段和路线页面上加一个开发者仪表盘和诊断信息，连续点按设置最底部的版本行就能解锁。具体怎么做，见[设置参考](../settings-reference/)。
