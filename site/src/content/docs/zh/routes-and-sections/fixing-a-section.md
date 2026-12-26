---
title: 修正一个路段
description: 重命名、裁剪、合并、关闭，以及每一种操作对你的用时有什么影响。
sidebar:
  order: 4
translatedFrom: 38f29ebf0dd98d60d80d7466f86eb6b36bf12b6c
claims:
  - says: A trim must keep at least five points of the section's line.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/sections/editing.rs#trimmed_line
  - says: A merge rebuilds the kept section's passes against its own line over the activities of both sections.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/sections/merging.rs
  - says: A merge can leave out activities that never pass over the kept line, and the preview lists them before anything is written.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/sections/merging.rs#merge_preview
  - says: A section can be switched off and back on.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/sections/editing/enabled.rs
  - says: Finding sections again leaves trimmed, accepted and switched-off sections as they are.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/sections/mod.rs#is_user_defined
---

检测能把大多数路段找对，也会有几个出错。下面每一种修正都由你来做，也由你来撤销。

## 重命名

点 **{{label sections.renameTitle}}**，输入一个你认得出来的名字。

{{walk section-rename}}

## 裁剪

拖动起点和终点的手柄，把路段剪到你想要的位置。裁剪后必须至少保留这条线上的 {{fact sections.minTrimPoints}} 个点，否则会被拒绝。裁剪后的路段是另一段路，所以它的用时是按新的线路来量的。

{{walk section-trim}}

## 合并

实际上是同一条路的两个路段可以合在一起。当一个路段附近有相似的路段时，它的页面会显示一条提示。点这条提示，**{{label sections.mergeSections}}** 面板就会打开。选另一个路段。Veloq 会基于两者的活动重新构建保留下来的那个路段。

{{gallery merge-confirm candidates}}

在写入任何内容之前，预览会列出合并后会被排除的活动。这些是没有经过保留线路的活动。这些活动仍然留在你的资料库里，只是不再计入那个路段。

## 关闭

你不想要的路段可以关闭，以后也可以再打开。打开路段的菜单，选择 **{{label sections.removeSection}}**。

{{walk section-switch-off}}

## 修正没有保留住的时候

重新查找路段是另一个单独的操作，叫 **{{label settings.reanalyzeSections}}**。它不会动你裁剪过或关闭过的路段。

{{walk detection-rescan}}
