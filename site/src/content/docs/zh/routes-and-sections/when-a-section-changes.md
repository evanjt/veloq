---
title: 当路段或路线改变时
description: 一条线为什么会移动、拆分、合并或消失，为什么可能要几次活动，以及怎么看懂改了什么。
sidebar:
  order: 5
translatedFrom: cff8332c0a912a974892fecfe5dcccf3d6278865
claims:
  - says: A line that moves a little sideways, with its ends close to where they were, is redrawn at once. A larger move waits until several activities in a row draw it there.
    proof: modules/veloqrs/rust/tracematch/src/sections/identity.rs#RECUT_SIDEWAYS_M
  - says: A section that is no longer found is dissolved only after the same run of activities, so one activity cannot make it leave.
    proof: modules/veloqrs/rust/tracematch/src/sections/identity.rs#DEFAULT_K
  - says: A longer cut that leaves off more than a set share of a section's activities is separate ground, and splits off.
    proof: modules/veloqrs/rust/tracematch/src/sections/identity.rs#SPLIT_SHED_SHARE
  - says: When two sections turn out to be the same ground, one takes the other over, and a much shorter section does not take a much longer one's ground.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/sections/identity.rs#MERGE_SIZE_RATIO
  - says: A section that left keeps its ground for a number of arrivals, and ground that forms again within it comes back as the same section.
    proof: modules/veloqrs/rust/tracematch/src/sections/identity.rs#TOMBSTONE_HORIZON_STEPS
  - says: A re-cut recalculates the record when the old best time was set over a different extent.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/sections/history.rs#KIND_PR_REBASED
  - says: Putting a stored version back pins it, and the pin stays until the athlete lets go of it.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/sections/history.rs#KIND_REVERTED
  - says: The Sections tab of an activity shows the newest change that names the activity under the section's row, and the changes of sections with no row below the list.
    proof: src/features/activity/components/ActivitySectionsSection.tsx
  - says: A change on an activity opens the section's history at that entry, which stays marked.
    proof: src/features/routes/screens/SectionHistoryCard.tsx
  - says: A section that merged or dissolved keeps its history, and its page points to the section that took over.
    proof: src/features/routes/screens/SectionHistoryCard.tsx
  - says: A route's history records activities joining and leaving, taking in and merging into other routes, splitting and dissolving.
    proof: modules/veloqrs/rust/veloqrs/src/migrations/m20261224_160832_route_history.sql
---

你的路段不是画一次就放着不管的。每一次新活动都是更多的证据，偶尔这些证据会说明一条线画得有点不对。Veloq 会重新画它，并记下原因。

## 什么会让路段改变

- **一条线移动了。** 新活动落在旧线旁边一点，所以这条线会照着它们重新画。路段还是同一个路段，只是落在稍有不同的地面上。
- **一个路段拆分了。** 较长的一次重新切分，只要还保留着这个路段的活动，就只是重画。如果它会丢掉超过 {{fact sections.splitShedPercent}}% 的活动，那就是另一块地面，会拆出去成为一个独立的路段。
- **两个路段合并了。** 两条线原来是同一块地面。其中一个接管，另一个并入它而退役。短得多的路段绝不会接管长得多的路段的地面。
- **一个路段消失了。** 这块地面不再被找到，所以这个路段被解散。

你也可以自己修改一个路段，这些修改同样会记在它的历史里。见[修正一个路段](../fixing-a-section/)。

## 为什么要几次活动

一次反常的活动不应该重画你的路段。一条线横向移动不超过 {{fact sections.sidewaysWaitMetres}} 米，且两端移动不到 {{fact sections.endWaitMetres}} 米时，会立刻重画。更大的变化要等到连续 {{fact sections.changeConfirmations}} 次活动都这样要求。不再被找到的路段，也要经过同样连续的几次活动才会被解散。

所以，一个变化会在第一次出现迹象之后，再过几次活动才显示出来。把一个资料库一次全部同步，最后得到的线，和一次活动接一次活动地同步完全一样。

## 变化显示在哪里

打开一次活动，点 **{{label activityDetail.tabs.sections}}** 标签。如果某个路段的线在这次活动前后变了，它那一行下面会用一行字说明。在这次活动上没有自己那一行的路段，会把它的变化列在列表下方的 **{{label sectionHistory.changesTitle}}** 卡片里。

点一个变化，就会打开这个路段的 **{{label sectionHistory.title}}**。你来时的那一条会被标出，页面会滚动到它。从路段的菜单也能到达同一个页面。

{{walk activity-section-change}}

这次活动只是恰好在变化前后。变化不是它造成的，所以那一行写的是路段发生了什么，而不是谁做的。

## 看懂前后对比，以及固定一条线

每一条记录都写明改了什么，能说明时也会写为什么：两端现在落在你大多数活动折返的地方，或者某一段因为很少有活动经过而被去掉了。下面列出变化之后的那些活动。

重新切分的记录有一个 **{{label sectionHistory.beforeAndAfter}}** 按钮。它在地图上只画出旧线和新线，让你看到它们在哪里分开。只有一条线的记录则改为 **{{label sectionHistory.showOnMap}}**。

重新切分可能会改变纪录。如果旧的最好成绩是在不同的范围上创下的，纪录会按路段当前的起点和终点重新计算，记录里也会写明。一连串什么也没改动的微小重画，会折叠成一行淡色的字，见[读懂一个路段](../reading-a-section/)。

**固定能保住什么。** 历史里保存着这条线以前的版本。**{{label sectionHistory.revert}}** 会把其中一个版本放回去，放之前会先问你。之后路段就固定在那条线上，识别会一直让它留在那里，直到你点 **{{label sectionHistory.unpin}}**。取消固定也会记在历史里，从那以后识别会重新画这条线。

{{walk section-history}}

## 路段消失后去了哪里

合并或解散的路段不会被删除。它的页面会打开它的历史，写明它后来怎样了。合并掉的路段会指向接管它的那个路段，保存有线的路段还可以恢复。如果在一个路段消失后的 {{fact sections.returnArrivals}} 次到达之内，这块地面又重新形成，它会作为同一个路段回来，带着它的名字和历史。

应用更新替换掉的路段也会保留。它们列在路线和路段设置里的 **{{label sectionHistory.seeRetired}}** 下面，恢复一个就会把它原样放回去。

{{walk settings-routes-and-sections}}

## 路线

一条路线是一组完整的活动，所以它的变化关乎谁在里面。它的历史写明一次活动什么时候加入或离开，路线什么时候收进了另一条路线或并入了另一条，什么时候有路线从它拆出，它的参考活动什么时候换了，以及它什么时候被解散。加入的活动会显示它匹配得有多接近。规则见[路线是怎么匹配的](../advanced/how-routes-are-matched/)。

合并掉的路线保留它的历史，它的页面会指向收进它的那条路线。从路线的页面打开它的历史，和路段的做法一样。
