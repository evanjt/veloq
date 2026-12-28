---
title: Garmin 手表
description: 把 Veloq 界面放到 Garmin 手表上，手表里存着的计划，一步一步跟随训练，以及 iPhone 能改做什么。
sidebar:
  order: 6
translatedFrom: e73e06d6ec76e435dd8fe8d3141559c0c6433a52
claims:
  - says: The Veloq screen is added to each sport's data screens on the watch, once for each sport, and Veloq cannot add it or start an activity there.
    proof: src/features/settings/components/GarminWatchPage.tsx
  - says: The watch holds the open sessions and races of the next days, today the first, up to a most, the dated ones before the ones for any day.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/watch_plan.rs#MOST_ENTRIES
  - says: The watch holds entries only for a window of days from today, today the first.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/watch_plan.rs#WINDOW_DAYS
  - says: The watch lists entries by its own date, so tomorrow's entry becomes today's with no phone near.
    proof: watch/garmin/source/PlanStore.mc#todayText
  - says: The activity menu on the watch lists the plan entries for the open activity's sport, and picking one follows it.
    proof: watch/garmin/source/LiftMenu.mc#plan
  - says: A LAP press moves a followed workout to its next step, and a step with no time or distance waits for it.
    proof: watch/garmin/source/LiftField.mc#onTimerLap
  - says: A followed step runs on the activity's timer, which stops with a pause, and the screen reads Paused.
    proof: watch/garmin/source/WorkoutScreen.mc#head
  - says: The step buzz is the phone's Vibrate at each step setting, sent to the watch with the plan.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/watch_plan.rs#current_settings
  - says: The plan goes to the watch only while the Plan on the watch switch is on, and turning it off makes the watch drop what it held.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/watch_plan.rs#plan_on
  - says: The watch writes the followed entry's handle into the activity, and an activity that names one open entry is joined to it as a recording, and with none or two it is left unpaired.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/plan_pairs.rs#join_named
  - says: An iPhone does not send the plan to the Veloq screen, and with the exchange on intervals.icu can send workouts to a watch it supports.
    proof: src/features/settings/components/PlanSettingsPage.tsx
---

Garmin 手表可以和 Veloq 一起跟随你的计划。Veloq 界面是手表自己活动界面上的一个数据字段，所以 Garmin 照常录制活动。Veloq 负责的是界面上的计划、步骤和路段。这个连接需要一部 Android 手机。如果你用的是 iPhone，直接跳到[在 iPhone 上](#on-an-iphone)。

手表上的力量训练部分，包括组数和休息，见[力量训练](../strength-workouts/)。这里不再重复。

## 添加界面

Veloq 无法把界面加到手表上，也无法在手表上开始活动。只有手表自己能做到。从 Garmin Connect 安装这个字段。手表为每种活动分别保存数据界面，所以你想在哪种运动里用 Veloq 界面，就要为那种运动各加一次：

1. 在手表上打开活动（Strength、Run 或 Bike）及其设置。
2. 选择 Data Screens，然后添加一个界面。
3. 把其中一个字段设为 Veloq 字段。
4. 开始活动，滚动到那个界面。它会先显示 Veloq，然后是你的计划。

先做 Strength，再做 Run，然后是 Bike。不同型号的菜单名称略有差别，请对照你手表的说明书。打开 **{{label remoteLink.title}}**，再打开 **{{label garminWatch.title}}**，某项运动的界面一旦打过招呼，它就会显示为已设置。

{{walk settings-linked-devices}}

## 手表里存着什么

手表存着接下来 {{fact recording.watchPlanDays}} 天（包括今天）还没完成的训练和比赛，最多 {{fact recording.watchPlanEntries}} 个条目。有日期的条目排在前面，不限日期的条目排在最后。备注和休假永远不会发过去。

手表有自己的日期。即使手机不在身边，到了新的一天，明天的条目照样会变成今天的，所以早上列表也是对的。

只有打开 **{{label garminWatch.watchPlan.switch}}** 时，计划才会发到手表。页面会显示手表确认收到的内容，以及是否有更新的版本在等待。关掉开关，手表就会丢掉它存着的内容。

## 跟随一个条目

在手表上打开一项活动，再打开它的菜单，选择 **Plan**。列表里是这项活动对应运动的条目，今天的排在最前。选一个，界面就会跟随它的步骤。

- 计时的步骤按活动的计时器走，距离的步骤按距离走。两者都没有的步骤会等着你。
- LAP 进入下一步。在等待中的步骤上，按 LAP 就是结束它的方式。
- 暂停活动，步骤的时钟也会跟着停。界面显示 Paused。
- 菜单里可以跳过一步、退回一步或停止跟随。

录制活动的是 Garmin，不是 Veloq。

## 活动回来时

手表会把你跟随的条目写进活动里。活动到达 Veloq 时，会与那个条目关联，条目显示为已完成。如果找不到那个条目，或者有两个对得上，就什么也不关联，活动保持未配对。你可以自己把它交给一个条目，做法见[计划训练](../planned-workouts/)。

## 选择路段

**{{label garminWatch.title}}** 页面上的 **{{label garminWatch.sections.listTitle}}** 列出手表存着的路段，每个都带着它的最佳时间。有更新的最佳时间等着发到手表时，那一行会说明。每一行都有 **{{label garminWatch.sections.alwaysInclude}}** 和 **{{label garminWatch.sections.leaveOut}}**。始终包含的路段最先发送。排除的路段永远不发送。再点一次这个选择，就把路段交还给 Veloq。你的选择会保存在备份里，退出登录时清除。

## 设置

**{{label garminWatch.title}}** 页面的 **{{label garminWatch.settings.title}}** 下有三项设置。手表确认每一项之前，会显示 **{{label garminWatch.settings.waiting}}**。

- **{{label garminWatch.settings.show_sections}}** 打开或关闭跑步时的路段。
- **{{label garminWatch.settings.buzz_finish}}** 让手表在终点震动。
- **{{label garminWatch.settings.buzz_rest}}** 让手表在休息结束时震动。

另外两项设置在别处。

- **{{label garminWatch.watchPlan.switch}}** 在 **{{label garminWatch.title}}** 页面上，负责把计划发到手表。
- **{{label planReminder.vibrateSwitch}}** 在 **{{label planReminder.pageTitle}}** 页面上。它在每一步让手表振动，手机也会振动。

## 保持最新

**{{label garminWatch.watchPlan.updates}}。** 目前就是这样运作的：活动打开时，手表才会听到手机的消息。Veloq 不保证一直关着的手表界面会被更新。

<a id="on-an-iphone"></a>

## 在 iPhone 上

计划不会发到手表上的 Veloq 界面，那需要一部 Android 手机。打开交换后，intervals.icu 可以把训练发到它支持的手表上。这是在 intervals.icu 上设置的。**{{label planReminder.pageTitle}}** 页面会说明这一点，交换开关也在那里。

{{walk settings-plan-exchange}}
