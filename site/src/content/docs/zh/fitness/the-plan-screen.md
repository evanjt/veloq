---
title: 计划页面
description: 把你一周的计划和你实际做的放在一起看，怎么打开它，以及怎么往这一周添加内容或复制另一周。
sidebar:
  order: 10
translatedFrom: adf272af5d9ee40a8b8ca0bcd7ac21199e5db552
claims:
  - says: The Plan screen shows one week, with the planned time, the time done and a target, a note row and a row for each entry.
    proof: src/features/plan/screens/PlanScreen.tsx
  - says: The Week plan card opens the Plan screen on the week it shows.
    proof: src/features/fitness/components/sections/WeekPlanCard.tsx
  - says: The Fitness header menu opens the Plan screen on this week.
    proof: src/features/fitness/components/FitnessHeaderMenu.tsx
  - says: A past entry with no activity paired shows the absent mark under done.
    proof: src/features/plan/lib/planWeek.ts#entryPassed
  - says: A workout from intervals.icu can be moved, changed or hidden in Veloq only, and intervals.icu keeps its own.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/plan_stand_ins.rs
  - says: A changed workout is counted once in the week, and a hidden one not at all.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/week_plan/plan_read.rs#build_weeks
  - says: A recording started from a changed workout carries no intervals.icu event number.
    proof: src/features/fitness/hooks/useWeekPlanActions.ts
  - says: An illness or injury mark cannot be changed or hidden.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/plan_stand_ins.rs#refusal_of
  - says: With the plan kept in step, a change to a workout from intervals.icu sends only the fields changed, and only while each still stands there as it was received.
    proof: modules/veloqrs/rust/veloqrs/src/net/exchange.rs#send_elsewhere
  - says: A change is compared with the event read by id in the same pass, never with a stored copy.
    proof: modules/veloqrs/rust/veloqrs/src/net/sync/plan_exchange/mod.rs#read_unread
  - says: A workout its source locks keeps the change in Veloq, and no request is made.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/plan_links.rs#event_may_change
  - says: A change made while keeping in step was off, or one restored from a backup, is sent only after Send this change.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/plan_links/switch.rs#answer_event
  - says: Steps replaced in Veloq, and words whose description changed there since, stay in Veloq after the rest is sent.
    proof: modules/veloqrs/rust/veloqrs/src/net/sync/plan_exchange/mod.rs#drop_sent
  - says: A tap on a race opens its own sheet, with the days to go counted from the athlete's own today.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/week_plan/race.rs
  - says: A race's finish time is the clock time of the activities that answered it, legs summed, and blank when any leg holds no clock time.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/week_plan/race.rs
  - says: A race's letter reads as words, such as Race B, on the week, the day sheet and Weeks.
    proof: src/features/fitness/lib/weekPlanView.ts#raceLabel
  - says: The day sheet draws one row a step, planned beside done, for an entry whose recording kept a step log.
    proof: src/features/plan/components/BesideTable.tsx
  - says: Workouts and plans lists saved workouts, endurance and strength together, newest used first, and saved plans.
    proof: src/features/plan/screens/PlanLibraryScreen.tsx
  - says: Saving weeks as a plan keeps sessions and notes on a day, and leaves out races, time off, targets, the week's note, pairs, links and series.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/week_plan/plan_use.rs#save_weeks_as_plan
  - says: A saved plan holds its own copy of every workout in it, so changing or deleting a saved workout never changes the plan.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/plan_templates.rs
  - says: Using a plan only adds, leaves out an entry equal to one already there, and writes nothing when a week would be too full.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/week_plan/plan_use.rs#use_plan
  - says: Deleting a saved plan leaves the entries already added from it.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/plan_templates.rs#delete
  - says: Keeping the plan in step lists what will go before it is turned on, folds past and changed entries unticked, and sends the day, sport, words, time, distance, steps and note.
    proof: src/features/settings/components/PlanExchangeOffer.tsx
  - says: Each own entry's day sheet line says where it stands with intervals.icu, and offers Use theirs, Keep mine, Send again or Send this change by state.
    proof: src/features/plan/screens/PlanDaySheet.tsx
---

一周的计划放在体能标签页的 **{{label weekPlan.title}}** 卡片上。**{{label plan.title}}** 页面就是同一周的全尺寸版本，把你计划的和你实际做的放在一起看。

## 怎么打开

有两种方式：

- **{{label plan.open}}**，在 **{{label weekPlan.title}}** 卡片底部。它会打开卡片正在显示的那一周，所以先把卡片翻到另一周，页面就会跟着去那一周。
- 体能标签页顶部菜单里的 **{{label plan.title}}**。它会打开本周。

{{walk fitness-plan}}

## 三个数字

在页面顶部，本周日期的下方：

- **{{label plan.planned}}** 是计划时间的总和，并说明有多少条目带有可加的时间（数字下方的小字会写成，比如“3 of 4 timed”，即 4 条里有 3 条带时间）。没有时间的条目仍然算一条，只是什么也加不上。
- **{{label plan.done}}** 是这一周内每一次活动的时间，**{{label plan.allActivities}}**，不论是否在计划之内。
- **{{label plan.target}}** 是本周的目标。对所有运动而言的一个时间目标会显示为时间。其他任何目标组合都会显示目标的数量，没有目标的一周则显示一个短横线。

页面上任何地方出现短横线，都表示没有来源提供这个数字。Veloq 不会用猜的来填。

## 本周备注

**{{label plan.weekNote}}** 显示你计划里这一周的第一条备注，没有时显示短横线。

## 每一天

这一周的每一天都有一行，一天有多个条目就有多行。一个条目显示它的运动、名称和两列，**{{label plan.columnPlanned}}** 与 **{{label plan.columnDone}}**。点一个条目，打开它所在的那一天。

在当天的面板上，如果一个条目的录制按它的步骤进行过，还会按每一步各有一行，计划的和实际做的并排，用这一步自己的说法。录制中没有做到的步骤写作 **{{label activityDetail.planSteps.notReached}}**。不打分，不打勾，也不上色。

没有计划的一天显示一个加号。点它可以为那一天添加条目。没有指定日期的条目放在末尾的 **{{label weekPlan.anyDay}}** 下面。

如果一个条目的日子已经过去，却没有配对任何活动，它的完成列显示短横线，读屏时读作 **{{label plan.noActivityPaired}}**。还在后面的条目，那里暂时什么也不显示。

打开一天，每个条目都有一张小表，左边是 **{{label weekPlan.planned}}**，右边是 **{{label weekPlan.done}}**，两者之间没有差值、百分比或颜色。行依次是 **{{label plan.measureTime}}**、**{{label plan.measureDistance}}** 和 **{{label metrics.trainingLoad}}**，力量训练则再按每个动作一行，把你计划的组数和你记录的组数并排放。没有来源提供的数字是短横线，绝不会猜。没有任何计划内容的条目，不显示计划列。

**{{label plan.otherActivities}}** 统计的是你做了、却没有被任何条目认领的活动。点它可以打开这些活动。

本周一个还没做的训练，在 **{{label weekPlan.start}}** 旁边有 **{{label weekPlan.placesRow}}**。点开会列出起点在 25 km 以内 <!-- figure: FIT_RADIUS_METRES in persistence/nearby_routes.rs --> 的你自己的路线和路段，最适合这次训练的排在前面，最多十个。每行就是一行：名称、长度、距离，以及为什么合适，计划的数值放在该地点的数值旁边。**{{label weekPlan.placesAll}}**、**{{label weekPlan.placesFlat}}** 和 **{{label weekPlan.placesClimbs}}** 把列表缩小到这一类路段。打开这张表从不会询问你的位置。它使用手机已有的位置，没有的话就在你常出发的地方附近找，并告诉你用的是哪个。没用到任何位置时会显示 **{{label weekPlan.placesNearMe}}**，只有点它才可能询问位置。路线行上的 **{{label weekPlan.startHere}}** 会为这次训练打开记录，并已跟随该路线，记录的路线列表随后以 **{{label recording.routeOverlay.fitsPlan}}** 打开。路段行没有这个按钮，因为路段不在手机上跟随。

周二就想好周六的坡冲在哪里练了？行上的 **{{label weekPlan.placeChoose}}** 会把这条路线或路段留在这次训练上，之后当天的面板会在原来 **{{label weekPlan.placesRow}}** 的位置显示它的名称。对已选了路线的训练点 **{{label weekPlan.start}}**，会打开记录并已跟随该路线。选中的那行写着 **{{label weekPlan.placeClear}}**，点它就取消选择。两种改动都有撤销。这个选择是计划的一部分，所以会进每一份备份，恢复时也会回来。之后被停用的路段，或被重新分组掉的路线，只是不再显示，检测把它找回来时又会出现。

## 比赛

比赛用文字带上它的字母：**{{label weekPlan.raceNoLetter}}**，后面跟 A、B 或 C，显示在这一周、它所在的那一天以及“周”列表里。没有字母的比赛就只写 **{{label weekPlan.raceNoLetter}}**。

点一场比赛，会打开它自己的面板，而不是它所在的那一天。面板按你自己的今天向起跑线倒数：还在前面时是天数，当天是 **{{label plan.race.today}}**，过去之后是 **{{label plan.race.past}}**。再往下是 **{{label plan.race.date}}**、**{{label plan.race.startTime}}**、**{{label plan.race.distance}}**、**{{label plan.race.priority}}**、**{{label plan.race.goal}}** 和 **{{label plan.race.finish}}**，在有内容可显示之前，每一项都用短横线占着位置，你写过备注的话也会显示。

**{{label plan.race.finish}}** 是与这场比赛配对的活动的计时时间，停顿也算在内。分段完成的比赛，比如游泳、骑行加跑步，会把各段加起来，并在 **{{label plan.race.legs}}** 下逐段列出。只要有一段没有计时时间，完赛时间就留空，而不是去猜。

在面板里：

- **{{label weekPlan.start}}** 开始录制这场比赛，适用于本周内、还没有配对任何活动的比赛。
- **{{label weekPlan.chooseActivity}}** 把你已经做过的一次活动与它配对。
- **{{label weekPlan.edit}}** 在编辑器里打开你自己的比赛。来自某个来源的比赛只能在那个来源里修改。
- **{{label plan.race.weeksBefore}}** 打开“周”列表，把这场比赛所在的那一周放在底部，备赛过程就排在它上面。

下一场比赛也排在“周”列表的最前面。点它可以打开同一个面板。

## 移动和复制条目

按住你自己的条目，打开它的菜单：**{{label weekPlan.tomorrow}}**、**{{label weekPlan.nextWeek}}**、**{{label weekPlan.pickDay}}**、**{{label weekPlan.copyTitle}}** 和 **{{label weekPlan.remove}}**。读屏软件会把同样的选项列为这一行的操作。来自某个来源的条目没有菜单。来自 intervals.icu 的训练仍然可以从它所在的那一天只在 Veloq 里修改，见下一节。

**{{label weekPlan.pickDay}}** 和 **{{label weekPlan.copyTitle}}** 会打开一个面板，里面有可以翻页的周和这一周的各天。确认之前，面板会告诉你将有什么落在那一天，其中有多少份副本是新的，有多少份已经与那里的某个条目相同。会让一周装不下的移动或复制，会整个被拒绝。

## 来自 intervals.icu 的训练

你的教练或训练计划放在 intervals.icu 上的训练属于 intervals.icu，所以 Veloq 不会在那边改动它。打开它所在的那一天，你仍然可以按你实际过的这一周来调整它，只在 Veloq 里生效：

- **{{label weekPlan.standInMove}}** 把它放到另一天。周四的间歇可以变成周六的。
- **{{label weekPlan.standInChange}}** 修改它的名称、时间、开始时间或描述。
- **{{label weekPlan.standInHide}}** 把它从这一周拿掉。

训练下方有一行说明发生了什么，比如“Changed in Veloq. intervals.icu still has Tuesday.”（已在 Veloq 中更改。intervals.icu 上仍然是周二。）**{{label weekPlan.standInOriginal}}** 会撤掉你的更改，并按 intervals.icu 上的样子显示这个训练。每一项操作都有自己的撤销，被隐藏的训练也能用它找回来。

改过的训练在这一周的数字里只算一次，算在你放的那一天。被隐藏的训练不计入任何数字。你的更改保存在 Veloq 和它的备份里。只要你的计划没有与 intervals.icu 保持同步，它就绝不会被发送到那边。你看到的描述是教练自己的描述，加上你的修改叠在上面，绝不是删减过的副本。

### 当你的计划保持同步时

在“训练计划”页面把 **{{label planExchange.switch}}** 打开后，按钮会写成 **{{label weekPlan.exchangeMove}}** 和 **{{label weekPlan.exchangeChange}}**，更改会立刻显示在这里，同时也发到 intervals.icu。隐藏仍然只在 Veloq 里。

开关打开时，收到的训练所在的那一天还会提供 **{{label planExchange.deleteAction}}**。它会先询问，标题是 **{{label planExchange.deleteTitle}}**，因为 intervals.icu 无法把删掉的训练放回去，而且别人可能正在那边看着它。**{{label planExchange.deleteConfirm}}** 会立刻在这里隐藏这个训练，并显示几秒钟的撤销。在这段时间内撤销，什么也不会发送。时间一到，Veloq 就在 intervals.icu 上删除这个训练，它在这里也会一直保持隐藏。**{{label common.cancel}}** 什么也不写入。

如果 intervals.icu 拒绝，这个训练会留在你的日历上，在这里重新画出来，通知面板会告诉你。如果训练在那边本来就已经没有了，那就直接没有了。

还欠着的删除不会保存进备份。

Veloq 在发送之前会再读一次这个事件，并且只发送你改过的字段。移动会把新的开始和结束时间一起发送，移动相同的天数。重命名只发送名称。标签、颜色、附件以及教练描述的其余部分保持原样。intervals.icu 带着你的更改回应之后，这个训练就按 intervals.icu 上的样子显示。

如果自从你改动之后，有人在 intervals.icu 上改了同一个字段，就什么也不会发送。训练下方的那一行会说两边都改过了，由你选择 **{{label planExchange.useTheirs}}** 或 **{{label planExchange.keepMine}}**。别人创建的训练，在改它的名称或描述之前会先询问你，因为他们在那边也看得到。

有些内容会留在 Veloq 里，那一行会这样说：

- 被它的来源锁定的训练。按钮仍然保留只在 Veloq 生效的名称。
- 修改描述，而自那以后 intervals.icu 上的描述也变过。你其他的更改仍然会发送。
- 你替换过的步骤，因为在 intervals.icu 上，步骤包含在描述里。
- intervals.icu 拒绝的更改。在你要求之前，不会再次尝试。

在保持同步关闭期间所做的更改，或者随着恢复回来的更改，不会自动发送。它所在的那一天会提供 **{{label planExchange.sendChange}}**。

如果之后 intervals.icu 又改了这个训练，它下方的那一行会这样说。由已更改的训练开始的录制不会链接到 intervals.icu 的事件，因为你做的已经不再是它所计划的。

疾病和受伤标记按收到的样子显示，不能更改或隐藏。

## 当你的条目和收到的条目是同一次训练

你自己计划了一次训练，而你的教练在 intervals.icu 上放了同一次训练。打开你自己那个条目所在的那一天，**{{label weekPlan.sameAsPick}}** 会列出这一周收到的训练。选一个，两者就画成一个：你的条目，下方有一行“Same as the session's name on intervals.icu”（与 intervals.icu 上的某某训练相同），并采用对其中任何一个作出回应的活动。不会向 intervals.icu 发送任何东西，也不会移动任何文字。

**{{label weekPlan.notTheSame}}** 收回这个说法，两个条目又各自画出。每一个都有自己的撤销。这个说法保存在 Veloq 和它的备份里。疾病和受伤标记从不提供这个选项。

## 重复一次训练

在条目面板的 **{{label weekPlan.more}}** 下，**{{label weekPlan.repeats}}** 可以把一次训练变成一个系列。选择 **{{label weekPlan.repeatEveryWeek}}** 或 **{{label weekPlan.repeatEverySecond}}**，勾选任何额外的星期几，再调整周数。面板会写出它将添加多少个条目以及最后一个的日期，会让一周装不下的重复会整个被拒绝。

系列里的每个条目都是独立的，有自己的训练，所以改其中一个，除非你要求，否则不会改其余的。在系列中的条目上，**{{label weekPlan.scopeOne}}** 是编辑、移动和移除的默认范围。**{{label weekPlan.scopeLater}}** 作用于这个条目和之后的每一个，并且先告诉你将有多少个改变。更早的条目保持原样。

## 复制一周

**{{label weekPlan.copy}}** 取一个更早的周的各行，即你在那一周实际做的，或者 intervals.icu 为那一周计划的训练和带日期的备注，把它们添加到屏幕上的这一周。在面板顶部翻到另一周，就会改为添加到那一周，这会复制来源周整周的训练和带日期的备注。计划的训练按你在这里看到的样子复制，在 Veloq 里改过或隐藏过的也包括在内，带着它的运动、名称、时间、距离和日期。它的步骤不会被复制。没有 intervals.icu 账号时，不提供这个选项。

## 移动一周

顶部菜单里的 **{{label weekPlan.moveWeekTitle}}**，会把你在屏幕上这一周里写的所有内容移到你翻到的那一周，但已经有活动对应的条目除外。

## 让计划与 intervals.icu 保持同步

有 intervals.icu 账号时，设置里的 **{{label planReminder.pageTitle}}** 页面有一个 **{{label planExchange.group}}** 分组，里面只有一个开关，**{{label planExchange.switch}}**。它在你打开之前是关着的，关着的时候，你自己的条目只留在 Veloq 里。

{{walk settings-plan-exchange}}

打开它时，会在发送任何东西之前先弹出一份列表，标题是 **{{label planExchange.listTitle}}**。它会统计将要发送的条目数，**{{label planExchange.all}}** 可以勾选或清除即将发送的那些。每个条目有自己的勾选框。有两类折叠在各自的一行下面，**{{label planExchange.show}}** 把它们展开，**{{label planExchange.fold}}** 再把它们收起：

- 过去的条目，默认不勾选。
- 开关关着期间改过的条目，默认不勾选。

如果你在今天之前有已配对的活动，还会多一行说明有多少个，它的勾选框决定这些配对是否也一起发送。**{{label planExchange.continue}}** 按勾选的内容打开开关，**{{label planExchange.notNow}}** 让它保持关闭。

发送的是每个条目的日期、运动、文字、时间、距离、步骤和备注。在 intervals.icu 上能看到那个日历的人都会看到这些。目标、休息时间和没有日期的条目从不发送。已经在 intervals.icu 上的训练不会重复发送。

它需要 intervals.icu 上的两项权限，在同一个页面一起请求：写入日历和写入活动。没有写入日历的权限，开关会保持关闭，页面会这样说明，并且什么也不会发送。没有写入活动的权限，你的条目仍然会发送，但配对留在 Veloq 里，**{{label planExchange.allow}}** 会再次请求这项权限。个人 API 密钥已经同时具备这两项。

开关下方有一行说明它的现状：上次什么时候发送，有多少个条目在等待，或者在关闭时有多少个已经在 intervals.icu 上。把开关关掉会停止发送，已经在 intervals.icu 上的一切保持原样。

### 当天面板上的每个条目

打开一天，你自己的每个条目都有一行，说明它的现状：

- **{{label planExchange.line.onIntervals}}**：已发送，两边相同。
- **{{label planExchange.line.waiting}}**：还没发送。
- **{{label planExchange.line.changedHere}}**：发送之后在 Veloq 里改过。**{{label planExchange.sendChange}}** 会把它发送出去。
- **{{label planExchange.line.changedOnBothBare}}**：两边都改过，并显示另一边的版本。**{{label planExchange.useTheirs}}** 采用 intervals.icu 的版本，**{{label planExchange.keepMine}}** 保留你的并把它发送出去。
- **{{label planExchange.line.removedThere}}**：已从 intervals.icu 上拿掉。条目留在 Veloq 里，**{{label planExchange.sendAgain}}** 会把它放回那边。
- **{{label planExchange.line.refusedBare}}**：intervals.icu 拒绝了它，给出理由时会附上理由。**{{label planExchange.sendChange}}** 会再试一次。
- **{{label planExchange.line.stays}}**：没有发送，因为没有勾选，有原因时会附上原因：过去的条目、没有日期的条目、目标、仍在进行的休息时间，或者只存在于 Veloq 的条目。

这里没有任何东西是凭猜测发送的。一个条目只有在你打开了开关并勾选了它，或者是在那之后创建的，才会发送。

## 整理这一周

顶部菜单里的 **{{label plan.arrange.menu}}**，会把你自己的每个条目变成可以拖动重排的一行。拖动它的手柄到另一天，在靠近屏幕顶部或底部处按住可以滚动，或者点上下箭头，一次移动一天。字体放大到一定程度之后，手柄会消失，箭头保留。来自某个来源的日历的条目在这里不能移动。

**{{label plan.arrange.title}}** 取代底部的栏。在点 **{{label common.done}}** 之前不会写入任何内容，它会把整周作为一次更改发送，并带一个撤销。**{{label common.cancel}}** 和返回会退出这个模式，如果你已经移动过什么，会先询问。如果你整理期间有条目改变或不见了，就什么也不会移动，并且消息会指出它。

## 为过去的周对号入座

屏幕顶部菜单里的 **{{label weekPlan.assignTitle}}** 会打开所有没有活动对应的过去的训练和比赛，一次四周。**{{label weekPlan.assignLoadMore}}** 会再往前翻。

如果那一天正好只做过一次同一运动的活动，并且那一天没有这项运动的其他未对应条目，这一行就会写出它。每个勾选框一开始都是空的，你勾选并点 **{{label weekPlan.assignButton}}** 之前，什么也不会分配。**{{label weekPlan.assignSelectAll}}** 勾选建议的那些，其余不动。有多个活动可选的一行写着 **{{label weekPlan.assignChoose}}**，并打开列表。附近没有任何活动的条目会被略去。

整批是一次更改，带一个撤销。如果页面打开期间有任何条目或活动已经被对应了，就什么也不会分配，页面会说明是哪一个。

## 底部的栏

在屏幕底部，换周时它保持不动：

- **{{label weekPlan.previousWeek}}** 和 **{{label weekPlan.nextWeek}}** 一次翻一周。
- **{{label weekPlan.thisWeek}}** 跳回当前这一周。你已经在那里时，它是暗的。
- **{{label weekPlan.add}}** 开始一个新条目。

做了更改之后，顶部的菜单会提供对它的撤销，把它放回去。

## 保存的训练和计划

顶部菜单里的 **{{label planLibrary.title}}** 保存你打算反复使用的内容。它有两个列表。

**{{label planLibrary.workouts}}** 放着每一个保存的训练，耐力和力量放在一起，最近用过的在最上面。点一个，打开它的编辑器。按住它可以重命名、复制或删除。修改保存的训练绝不会改写某一周：每个条目都有自己的副本。当即将到来的条目仍然保留着旧版本时，Veloq 会提议更新它们，已经过去的和已经对应了活动的条目则不动。

**{{label planLibrary.addFromFile}}** 在训练下方，读取一个 FIT、ZWO、MRC 或 ERG 训练文件，并在写入任何内容之前先显示出来：步骤条、步骤数、运动，以及文件里有、而由步骤组成的训练装不下的东西，比如屏幕消息。没有写明运动的文件会请你选择跑步、骑行或游泳。ZWO 或 MRC 文件里的目标仍然是你 FTP 的百分比，ERG 文件或以瓦特为单位的 FIT 文件里则仍然是瓦特。**{{label planLibrary.addToDay}}** 把它放到你选的那一天，**{{label weekPlan.saveForReuse}}** 把它保存进你保存的训练里，不带日期。每一项都是一次更改，有自己的撤销。已录制的活动会被送到 **{{label planLibrary.fileOpenImport}}**，力量训练文件会被送到力量训练导入。超过 512 KB，或者步骤多于一个训练所能容纳的文件，会被拒绝，并附上原因。

**{{label planLibrary.plans}}** 放着你保存的计划。要建一个，在“周”列表里点 **{{label plan.weeks.select}}**，勾选这些周，然后点 **{{label planLibrary.saveAsPlan}}**。计划只取复制一周所取的内容：某天的训练和备注。比赛、休息时间、目标、本周备注、已配对的活动、链接和重复都会略去。每个训练都是整个放进去的，所以无论这个训练之后怎样，计划都保持你保存时的样子。

一个保存的计划会按它的各周打开，比如“Week 2 of 8”（第 2 周，共 8 周），不带日期。用与其他任何条目相同的面板来编辑条目。这只改计划本身，绝不会改你的日历。

**{{label planLibrary.beginPlan}}** 只问一件事：从某个周一开始，还是在你计划里已有的一场比赛那里结束，这样为半程马拉松安排的八周备赛就会在比赛周结束。它会列出它所填充的每一周、要添加什么，以及那里已经有什么。它只会添加。与那一周已有条目相同的条目会被略去，如果某一周会装得太满，就什么也不写入，并点出那一周。整个计划可以用一次撤销全部撤掉。

删除一个保存的计划，不会影响已经从它添加的条目。Veloq 自己不附带任何计划。
