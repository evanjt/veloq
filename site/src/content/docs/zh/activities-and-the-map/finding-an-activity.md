---
title: 查找活动
description: 按名称搜索，按日期、距离、时长、爬升、运动类型和标签缩小范围，以及什么都匹配不到时怎么办。
sidebar:
  order: 3
translatedFrom: 98706ba3a5851cab3d259b452791e20069641b3a
claims:
  - says: The search field looks through the whole library on the phone, matching the name or the sport, ignoring case, accents and surrounding spaces.
    proof: src/features/activity/lib/feedFilter.ts
  - says: The filter panel has Last 90 days, This year and Last year presets, and bars for date, distance, duration and climb.
    proof: src/features/activity/components/FeedFilterPanel.tsx
  - says: A bar with both handles on its ends is no filter.
    proof: src/features/activity/lib/feedFilter.ts
  - says: Filters of different kinds all have to hold, and chips of one kind are alternatives.
    proof: src/features/activity/lib/feedFilter.ts
  - says: When the phone's list runs out and a name or dates are set, the feed offers a search of intervals.icu.
    proof: src/features/activity/lib/remoteSearch.ts
---

点动态顶部的搜索框：它会打开筛选，也可以输入名称。两者都作用于手机上的整个资料库，而不只是你已经滚动过的那部分。

{{walk tab-feed}}

## 搜索

搜索框会匹配活动的名称或运动类型。大小写、重音符号和多余的空格都不影响，所以大写字母照样能找到小写的名称。运动类型也算：搜索“开放水域”类型就能找到游泳。点进搜索框会打开筛选。提交名称后筛选会收起，名称会作为一个小标签保留，关闭搜索则会清除名称并收起筛选。

## 筛选

面板打开时，会固定在列表上方。

{{walk feed-filter-panel}}

- **运动标签**，比如骑行、跑步、水上、步行和力量。
- **四个按钮**：日期、距离、时长和爬升，在手机上排成两行两列。按下一个，它的滑杆会显示在下面，并收起其他的；再按一次就收起。已设置筛选的按钮会高亮。每条滑杆有两个滑块，都留在两端就等于没有筛选。日期滑杆带有预设：最近 90 天、今年和去年。
- **爬升**可在“总计”和“每公里”（英制单位下为“每英里”）之间选择，共用一条滑杆。“总计”是累计爬升的米数。“每公里”是用爬升除以以公里计的距离，所以不到一公里的活动，或没有距离、没有爬升的活动，没有这项数值，设置期间会被排除。两者可以同时设置，并且叠加生效。如果资料库里没有任何活动有爬升，这个按钮就不会出现；设置了爬升范围时，也不会提供在你的 intervals.icu 账号里搜索。
- **标签**，按使用次数从多到少排列。标签从哪里来，参见[编辑活动](../editing-an-activity/)。

不同种类的筛选会叠加：一次跑步，并且超过十公里，并且是去年的。同一种类的标签是“或”的关系：选了两项运动，就会显示其中任意一项。

面板收起时，每个生效的筛选会显示为一个可以移除的小标签，并带有匹配数量。

## 什么都没找到

动态会说明用了哪些筛选，并提供 **{{label common.clearFilters}}**。

## 手机里没有时

如果列表已经到底，而你输入了名称或设置了日期范围，就会出现 **{{label feed.remote.offer}}**。它会去问 intervals.icu，把找到的内容显示在单独的标题下，点其中一项就会下载并打开它。这需要已连接 intervals.icu 账号。intervals.icu 会限制按名称搜索返回的数量，达到上限时应用会告诉你。

地图有它自己的筛选，参见[地图](../the-map/)。
