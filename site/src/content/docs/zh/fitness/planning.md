---
title: 安排你的训练
description: 安排本周或任何一周，回头看，把你做了的认领给你计划的，每天早上收到提醒。不需要 intervals.icu 账号。
sidebar:
  order: 9
translatedFrom: a6933bf07798a3b2c83b864a2aba8d9557f4d472
claims:
  - says: The plan is kept on the phone, held in every backup and needs no intervals.icu account.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/week_plan/plan_read.rs#build_weeks
  - says: Weeks lists the weeks of the plan, earlier and later, and a week opens from it.
    proof: src/features/plan/screens/PlanWeeksView.tsx
  - says: A race has its own sheet, and Weeks can show the weeks before it.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/week_plan/race.rs
  - says: Assigning past weeks lists past sessions and races that no activity answers, and assigns only what the athlete ticks.
    proof: src/features/plan/screens/PlanAssignScreen.tsx
  - says: An activity's page can add the activity to an entry, change its entry, or start a new entry from it.
    proof: src/features/fitness/lib/activityPlan.ts
  - says: Saving weeks as a plan and using a plan only add, and never change a week already written.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/week_plan/plan_use.rs#use_plan
  - says: The Share the plan sheet writes a calendar file or a spreadsheet for the days chosen.
    proof: src/features/plan/screens/PlanShareSheet.tsx
  - says: A workout file is read and shown before anything is added to the plan.
    proof: src/features/plan/lib/workoutFile.ts
  - says: The daily reminder holds one notification a day for each of the next 14 days, none for a day with nothing planned.
    proof: src/features/settings/lib/planReminder/planReminder.ts
  - says: The Plan widget keeps the coming week on the phone and picks today by the phone's date.
    proof: modules/veloqrs/rust/veloqrs/src/widget_snapshot/plan.rs#shown
---

Veloq 里的计划是你自己的。在手机上写它，一周乱了套就改它，把你做了的放在你打算做的旁边。这一切都不需要 intervals.icu 账号。如果你有账号，计划还可以与它保持同步，那是你以后再做的选择，放在最后讲。

## 你的第一周

打开体能标签页，进入日历页面。**{{label weekPlan.title}}** 卡片就是这一周。在某一天点 **{{label weekPlan.add}}**，比如周二，输入你的计划，比如“轻松跑，45 分钟”。这就够了。运动、时间和其他内容都放在 **{{label weekPlan.more}}** 下面，等你需要时再填。

{{walk fitness-plan}}

**{{label plan.title}}** 页面就是同一周的全尺寸版本。进入它的两种方式、顶部的三个数字，以及每一行的意思，见[计划页面](../the-plan-screen/)。

## 平常的一周

大多数的周，都是上一周改一改。**{{label weekPlan.copy}}** 会带入更早一周的各行，或者你在那一周实际做的。按住一个条目，可以把它移到明天、下周或任意一天。在 **{{label weekPlan.more}}** 下，**{{label weekPlan.repeats}}** 把一次跑步或一次游泳变成每周或每两周重复一次的系列。

休假有自己的一类条目，带有第一天和最后一天，还没结束时就不填最后一天。一周还可以放一条备注，以及时间、距离或负荷的目标。目标是你写下的数字。Veloq 不会为它计算任何东西，也不会替它填任何东西。

## 往回看，也往前看

任何一周都能打开，过去的或将来的，年份不设限。用 **{{label weekPlan.previousWeek}}** 和 **{{label weekPlan.nextWeek}}** 逐周翻，或者打开 **{{label plan.weeks.switchWeeks}}**，以列表的方式看这些周。打开上个月或几年前的一周，并不比打开本周更费事。

在“周”列表里，**{{label plan.weeks.select}}** 勾选几周，用来 **{{label plan.weeks.copy}}**、**{{label plan.weeks.move}}**，或存成一个计划。

## 比赛，以及到比赛的那几周

**{{label weekPlan.addRace}}** 把一场比赛放在某一天，并用一个字母表示它有多重要。点它会打开它自己的面板，面板会倒数剩下的天数。**{{label plan.race.weeksBefore}}** 打开“周”列表，把这场比赛放在底部，备赛过程就排在它上面。

## 保存的训练和计划

**{{label planLibrary.title}}** 在计划页面顶部的菜单里，放着你会重复使用的训练，比如一组游泳课表或一次练腿日，还有计划。计划是一串没有日期的周。**{{label planLibrary.beginPlan}}** 让它从某个周一开始，或者让它结束在你计划里已有的一场比赛上，这样八周的备赛就正好结束在比赛那一周。使用计划只会添加内容。它绝不会改动你已经写好的周。

**{{label planLibrary.addFromFile}}** 读取 FIT、ZWO、MRC 或 ERG 训练文件，并在写入任何内容之前先把它显示出来。

## 把计划发出去

**{{label plan.share.title}}** 在顶部的菜单里，把你选的日子写成一个日历文件或一个电子表格。没有指定日期的条目只出现在电子表格里。

## 认领你做了的

Veloq 从不替条目挑选活动。只有你说了算，或者录制是从那个条目开始的，条目才会有活动对应。不会只凭日期或运动就自动配对。

你可以在四个地方说了算：

- 从条目：打开它所在的那一天，选 **{{label weekPlan.chooseActivity}}**。
- 从活动：它的菜单里有 **{{label weekPlan.planRow}}**，可以把它加到一个条目上、改换它的条目，或者用它开始一个新条目。
- 录制之后：回顾页里有一行 **{{label recording.plan.row}}**。
- 一次处理很多：**{{label weekPlan.assignTitle}}** 在计划页面顶部的菜单里，列出没有任何活动对应的过去训练和比赛。如果当天做过一次同一运动的活动，这一行会写出它的名字，但每个复选框一开始都是空的。勾上对的那些，按 **{{label weekPlan.assignButton}}**。这一批算一次修改，附带一次撤销。

没有任何活动对应的过去条目，在完成一栏显示短横线。它绝不会被说成是错过了。

## 早晨的提醒

在设置的 **{{label planReminder.pageTitle}}** 页面里，**{{label planReminder.switch}}** 在你打开之前都是关的。打开后，它会列出当天计划的训练和比赛。没有任何计划的一天不会收到提醒。

手机里存着接下来 14 天的提醒。如果你 14 天不打开 Veloq，提醒就会停下，直到你再次打开它。页面在开关下方也写明了这一点。提醒只走一个通道，**{{label planReminder.channelName}}**，所以它的提示音和锁屏设置，你可以在手机自己的设置里随意改。

{{walk settings-plan-exchange}}

## 在主屏幕上

计划小组件显示今天，中号小组件还会显示接下来的两天。点一行，计划就会在那一天打开。怎么设置见[小组件和快捷方式](../../recording/widgets-and-shortcuts/)。

## 搭配 intervals.icu

有 intervals.icu 账号时，你日历里的训练会和你自己的条目显示在同一周里。你可以只在 Veloq 里移动或修改其中一个。让你自己的条目与 intervals.icu 保持同步，是 **{{label planReminder.pageTitle}}** 页面上的一个开关，**{{label planExchange.switch}}**，在你打开之前都是关的。两者都见[计划页面](../the-plan-screen/)和[交换计划](../../sources/exchanging-plans/)。

没有账号时，计划完全一样，只是没有收到的训练可以显示。
