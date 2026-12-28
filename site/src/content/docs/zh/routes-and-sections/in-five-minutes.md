---
title: 五分钟了解路线和路段
description: 路线和路段是什么，它们在应用的哪里，以及最值得先做的两件事。
sidebar:
  order: 2
translatedFrom: 47d53dadff5eb30927239508013bf2c08ddb8f59
claims:
  - says: A route needs at least the minimum length, and its length must be close to the others in its group.
    proof: modules/veloqrs/rust/tracematch/src/grouping.rs#min_route_distance
  - says: A section needs at least the minimum number of visits, a shorter stretch needs more of them, and a large library needs one more.
    proof: modules/veloqrs/rust/tracematch/src/sections/unified.rs#required_visits_for_length
  - says: Detection runs on the phone, and settings let you switch route matching off.
    proof: src/i18n/locales/en-GB.json#routeMatchingOff
  - says: The Climb control on Sections offers one measure at a time, total climb or average grade, and choosing the other clears the band set.
    proof: src/features/routes/components/NarrowingPanel.tsx
  - says: A section's total climb is the figure its row prints, the loss of a descent, the gain of a climb, and none under the least the row prints.
    proof: modules/veloqrs/rust/veloqrs/src/sections/mod.rs#shown_elevation
  - says: A route's climb is the climb of its representative activity, and a route whose activity is under a kilometre has no climb per kilometre.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/routes_screen.rs
  - says: A section or route with no figure for the measure chosen is left out while a band of that measure is set.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/routes_screen.rs
  - says: Sections and routes share one narrowing panel, opened from the filters button on each list.
    proof: src/features/routes/components/NarrowingPanel.tsx
  - says: With the panel shut, each set filter is a chip that removes only itself, and clear all appears once two are set.
    proof: src/features/routes/components/CatalogueListHeader.tsx
  - says: Within keeps the sections and routes within 5, 10, 25 or 50 km of you, and asks for your location first.
    proof: src/features/routes/lib/routesScreenQuery.ts#WITHIN_KM_STEPS
---

在设置里打开 **{{label settings.routesAndSections}}**，就能看到 Veloq 找到了什么。本页的一切都来自你已经同步的活动。

{{walk settings-routes-and-sections}}

## 路线

路线是一组走过同一条路径的活动。两次活动重叠至少 {{fact matching.minMatchPercent}}%，长度相差在 {{fact matching.lengthDifferencePercent}}% 以内，并且各自至少 {{fact matching.minRouteMetres}} 米长，它们就会归入同一条路线。方向无所谓。周日环线顺时针骑和反过来骑，是同一条路线。

**{{label narrow.climb}}** 按钮按爬升来筛选列表，每次只用一种度量。**{{label narrow.climbTotal}}** 保留代表活动的爬升落在该范围内的路线，单位是米，使用英制单位时是英尺。**{{label narrow.climbPerKm}}** 保留爬升除以该活动长度后落在该范围内的路线，单位是米每公里，使用英制单位时是英尺每英里。不到一公里的活动没有每公里的数值，所以设置了这个范围时，它的路线会被排除。没有爬升的路线，只要设置了爬升范围就会被排除。选另一种度量，会清除你已设置的范围。

点 **{{label routes.filters}}** 打开筛选面板。**范围**按钮从五公里到五十公里，保留离你当前位置在所选距离以内的路线。它们需要你的位置，在你允许之前面板会请求。**{{label narrow.usualTime}}** 保留你通常在某个时间段骑的路线。**{{label narrow.months}}** 保留你在所选月份骑的路线，十二个月可以任意组合。**{{label narrow.length}}** 保留某个长度范围内的路线。爬升、长度、常骑时间和月份一次只能展开一个。

面板收起时，每个已设置的筛选条件会在列表上方显示为一个标签。点标签上的叉，只会移除这一个条件。设置了两个或更多时，**{{label narrow.clearAll}}** 可以全部移除。

{{walk insights-routes}}

## 路段

路段是你的多次活动共用的一段路。Veloq 需要在一段路上经过好几次，才会称它为路段。这段路越短，需要的次数越多，长的需要 {{fact sections.visitTiers.visits4}} 次，短的需要 {{fact sections.visitTiers.visits1}} 次，超过 {{fact sections.visitTiers.libraryOver}} 次活动的资料库还要多 {{fact sections.visitTiers.libraryExtra}} 次。对照表在[路段是怎么找出来的](../advanced/how-sections-are-found/)。

每个路段保留一条真实的轨迹：你自己某次活动走过的那条线。它从来不是几次活动的平均。

**{{label narrow.climb}}** 按钮按爬升来筛选列表，每次只用一种度量。**{{label narrow.climbTotal}}** 用每一行所印的数值：上坡路段的爬升，下坡路段的下降，两者都不是的则取其中较大的。单位是米，使用英制单位时是英尺。**{{label narrow.climbGrade}}** 用路段的平均坡度，以百分比表示并带正负号，所以下坡的坡度是负的。你选的度量没有数值的路段，在设置了该范围时会被排除，选另一种度量会清除你已设置的范围。公制还是英制，由[显示、单位和语言](../../activities-and-the-map/display-units-and-language/)里的设置决定。

点 **{{label routes.filters}}** 打开与路线列表相同的筛选面板。**范围**按钮从五公里到五十公里，保留离你当前位置在所选距离以内的路段，需要你的位置。**{{label narrow.faster}}** 和 **{{label narrow.slower}}** 保留最近 3 次经过朝那个方向变化、且变化大于该路段自身波动的路段，前提是它已有 6 次经过。两者只能设置一个。它们下面的说明写着：{{label narrow.trendNote}}。**{{label narrow.kindAll}}**、**{{label narrow.kindClimbs}}** 和 **{{label narrow.kindDescents}}** 分别保留所有路段、只保留上坡的，或者只保留下坡的。**{{label narrow.lastDone}}** 保留你在最近 7、30、90 或 365 天内骑过的路段。爬升、长度和最近一次一次只能展开一个。

面板收起时，每个已设置的筛选条件会在列表上方显示为一个标签。点标签上的叉，只会移除这一个条件。设置了两个或更多时，**{{label narrow.clearAll}}** 可以全部移除。

{{walk insights-sections}}

## 最值得先做的两件事

1. 打开一个你常骑的路段，看看它的最佳成绩。这是最快明白这一页有什么用的办法。
2. 给它起一个你认得出来的名字。重命名就在路段的页面上。

## 看起来不对的时候

太长、太短，或者把一个停车场也包进来的路段，可以手动修正。见[修正一个路段](../fixing-a-section/)。如果整张地图看起来都不对，先从设置入手，[调校](../advanced/tuning/)里说明了每一项的作用。

如果你在设置里关闭了路线匹配，Veloq 就不再对活动分组。已经找到的内容会留在原处。
