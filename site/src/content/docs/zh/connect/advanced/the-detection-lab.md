---
title: 检测实验室
description: 在保留任何设置之前，电脑怎么针对一个骑行区域试验路段和路线分组的设置。
sidebar:
  order: 2
translatedFrom: cc5f4882069cb01673fab747db34195b7ff04537
claims:
  - says: The lab offers the section settings or the route grouping, and the address holds the mode, the riding area and each value under trial.
    proof: web/connect/detectionLab.ts#labMode
  - says: The phone is asked for the riding areas, ranked by visits, and the first is chosen unless the address names another.
    proof: web/connect/detectionLab.ts#labArea
  - says: The lab is offered only when the phone lists every method it asks.
    proof: web/connect/detectionLab.ts#labListed
  - says: A section run is one slot on the phone, shared with its own preview screen, so a release while a run is in flight cancels it and starts another, and an answer about a superseded run changes nothing.
    proof: web/connect/detectionLab.ts
  - says: A value the engine would refuse is the held one.
    proof: web/connect/detectionLab.ts#trialOf
  - says: The before and after lists and the pairing of their sections come from the engine, and the page compares nothing.
    proof: web/connect/detectionLab.ts
  - says: Leaving the lab with values tried drops them, and keeping them asks first, because it analyses the whole library again.
    proof: web/connect/pages/DetectionLab.tsx
  - says: Detection is held while the phone finishes other work, and the lab says so and lifts by itself.
    proof: web/connect/pages/DetectionLab.tsx
---

在实验室里，你可以在检测设置真正生效之前，看到它会带来什么。真的改一个设置，意味着手机要把整个资料库重新分析一遍。实验室会在一个骑行区域上运行同样的检测，并把结果画在你现有结果的旁边。

{{walk connect-detection-lab}}

## 它显示什么

**{{label connectPage.detectionLab.mode}}** 选择要试的内容：路段设置，或 **{{label connectPage.detectionLab.modeGrouping}}**。**{{label connectPage.detectionLab.area}}** 列出你骑得最多的地方，各以名称和到访次数显示，在你选别的之前，默认选第一个。**{{label connectPage.detectionLab.values}}** 是滑块，范围是引擎跑过的那些范围，起点是手机现在持有的值。

在路段模式下，地图会画出手机现在有的路段，以及新的值会改变什么。图例用颜色说明你能读出的三件事：**{{label connectPage.detectionLab.legendRidden}}**、**{{label connectPage.detectionLab.legendMerged}}** 和 **{{label connectPage.detectionLab.legendDropped}}**。**{{label connectPage.detectionLab.changes}}** 列出每个路段及它有什么变化，或者说 **{{label connectPage.detectionLab.noChanges}}**

在分组模式下，页面会统计路线：**{{label connectPage.detectionLab.groupingNowThen}}**。

## 一次试验怎么运行

松开滑块会在手机上开始一次运行，页面会显示它的进度。手机上只有一个路段运行的位置，它自己的预览界面用的也是同一个。所以在一次运行进行中松开滑块，会取消那次运行并开始另一次，而较早那次运行迟到的回答会被丢弃，地图就不会画出两次运行混在一起的结果。

如果手机正在运行它自己的预览，实验室会说 **{{label connectPage.detectionLab.busy}}** 如果它在其他工作完成之前暂缓检测，会说 **{{label connectPage.detectionLab.held}}**，没完成的预览会写出它可以再次运行的时间。

实验室自己不做任何比较。前后两个列表由引擎生成，并由引擎说明哪个路段对应哪个路段，所以实验室和手机自己的预览结果一致。

你输入的值如果引擎会拒绝，就不会被试验，实验室会保留手机现有的那个值。

## 保留或离开

**{{label settings.previewKeep}}** 会把这些值应用到手机上，之前会有一个确认，说明它的代价：**{{label settings.previewKeepWarning}}** 对分组来说，它说的是 **{{label settings.groupingKeepWarning}}** **{{label settings.previewDiscard}}** 会丢弃这些值。试过一些值后离开页面，会先问一下，而这些值不会被保留。

这些值是什么意思，以及每一个对路段有什么影响，见[调优](../../../routes-and-sections/advanced/tuning/)。同样的试验也能在手机的设置里运行，在路段预览中。
