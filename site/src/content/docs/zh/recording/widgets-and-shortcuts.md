---
title: 小组件和快捷方式
description: 主屏幕小组件，它们有多新，以及从应用外直接打开 Veloq 并准备好录制的各种方式。
sidebar:
  order: 6
translatedFrom: dc940169f3ba9c1e62f4959bd3d53a6092cc527c
claims:
  - says: Every one-tap way into recording opens the record screen idle, so a tap in a pocket does not start a recording.
    proof: src/features/recording/lib/armCountdown.ts
  - says: On Android a Quick Settings tile opens an activity, and on iPhone a Control, Siri, Spotlight and Shortcuts can open one.
    proof: widget/android/java/RecordTileService.kt
  - says: A Control needs iOS 18, and Siri and Shortcuts offer a start phrase for the sports the athlete has recorded.
    proof: widget/ios/shared/VeloqAppShortcuts.swift
  - says: Choosing the metrics of the summary widget on an iPhone needs iOS 17, and an older iPhone gets a fixed set.
    proof: widget/ios/VeloqWidget/WidgetMetricIntent.swift
  - says: The widget age line turns amber after a day, on Android and on iPhone.
    proof: widget/android/java/SnapshotAge.kt
  - says: The Android widget refreshes in the background on a schedule, and every sync refreshes it.
    proof: modules/veloqrs/android/src/main/java/com/veloq/WidgetDataRefreshWorker.kt
  - says: Signed out or in the demo, a widget shows sample data marked as the demo.
    proof: src/features/home/lib/widgetSnapshot.ts
  - says: The Plan widget picks its days by the phone's date, so it moves on at midnight without the app, and each row opens Plan on that day.
    proof: widget/android/java/PlanWidgetModel.kt#dayUrl
  - says: A note, and an illness or injury mark a source sent, never reach the Plan widget.
    proof: modules/veloqrs/rust/veloqrs/src/widget_snapshot/plan.rs#shown
  - says: A plan change asks for a widget refresh.
    proof: src/features/home/hooks/usePlanWidgetRewrite.ts#scheduleWidgetSnapshot
---

Veloq 有五个主屏幕小组件，还有几种打开应用并准备好录制的方式。这一切都在手机上完成，不会向服务器发送任何内容。

## 小组件

- **摘要**：一个主要数值，它在图表覆盖的天数里变化了多少，以及一张只画主要数值的图，并印出它的两条界限。较大的尺寸会加上状态、你的辅助数值和一个录制按钮。见下文。
- **最近活动**：最近一次活动，它在自己的路线上与以往相比如何，以及有没有记录。
- **洞察**：你的重点洞察，你可以选择要哪几类。
- **力量**：最近三十天的人体示意图。

- **计划**：今天的计划，中号小组件还会显示接下来的两天。见下文。

在 Android 上每个小组件都可以调整大小，摘要和洞察有一个设置界面，你可以在里面选最多四个辅助数值。摘要的设置界面里还可以选择是否显示疲劳线。在 iPhone 上，小组件只能放在主屏幕上，不能放在锁屏上。选择数值或洞察的类型需要 iOS 17，更旧的 iPhone 显示一组固定的内容。

### 摘要显示什么

每种尺寸的阅读顺序都一样：名称、一个大数字、用文字说明的变化，然后是图表。

- **小**：主要数值及其变化，比如“30 days”上方的“+6”，然后是主要数值的图表。如果空间够宽，状态及其区间会在主要数值旁边。
- **中**：左边是主要数值、它的变化和图表。右边是疲劳的数字、带区间的状态，以及你的辅助数值。框太矮或文字太大时，会先去掉最后几个数值。
- **大**：同上，另外还有六周的状态，叠在它的各个区间上。高度从 300 dp 起，疲劳在主要数值下方也有自己的图表。

变化覆盖的是图表显示的那些天，说明文字会写明天数。历史不足时，它会写实际的天数。

图表只画主要数值。疲劳线默认是关闭的，所以它不再与主要数值共用一张图。要打开它，可以在应用里的摘要卡片设置中使用 **显示疲劳线**，或者在 Android 上用小组件自己设置界面里的选项，在 iPhone 上用它的编辑界面。这样疲劳会有自己的图表，带有名称、数字和界限。在小号或中号小组件上，它会占用最后几个辅助数值的位置。如果框太小放不下两者，疲劳就只显示为一个数字。

没有体能数据来源时，小组件以本周的时间打头，然后是本周的活动和体重，不画图。小组件自己设置界面里的主要数值选项，除了体能、状态和 HRV，也列出本周，设成这几项之一的小组件会保持原样。

图表的刻度不从零开始。它从显示的这些天里的最低值到最高值，向外取整，宽度不会小于 10 点。两条界限都会印出来，线下面没有填充。所以平稳的一个月看起来也可能很陡，请看界限和用文字写的变化。 <!-- figure: LOAD_PLOT_SPAN in home/lib/plotScale.ts -->

小组件在每次同步后刷新。Android 在有网络和电量富余时，还会每六小时刷新一次，如果你开启了后台 Garmin 检查，它会在同一轮里先运行。iPhone 大约每四小时重新加载一次，但具体何时由 iOS 决定。超过一天没有刷新，两个平台上的时间行都会变成琥珀色。退出登录或在演示模式下，小组件会显示标有演示的示例数据。

### 计划显示什么

计划就是你的一周放在主屏幕上，省去了滚动。小号显示今天的第一个条目，并附上当天其他计划的数量。中号显示今天、明天和后天，每天一行。没有安排的日子会写明这一点，不管有没有，各行的位置都不变。

小组件把接下来一周的计划存在手机上，并按手机自己的日期取今天，所以午夜时它会自己翻页，不用打开 Veloq。点一行，计划就会在那一天打开。

比赛、训练和你自己的休息时间会显示。备注不会出现，来源发来的疾病或受伤标记也不会，因为任何人都能瞄一眼主屏幕。接下来一周没有安排，或者 Veloq 还没有写入计划时，小组件会请你打开 Veloq。退出登录或删除资料库会清除它。

## 从应用外开始录制

下面每一种都会打开 Veloq 的录制界面，并选好运动类型。你仍然要自己点开始。这是故意的，这样口袋里误碰一下也不会录制任何东西。

| | Android | iPhone |
|---|---|---|
| 长按应用图标 | 最近的三种运动 | 最近的三种运动 |
| 快速设置图块 | 有 | 没有 |
| 控制中心、锁屏、操作按钮 | 没有 | iOS 18 及更新版本 |
| Siri、聚焦搜索、快捷指令 | 没有 | “在 Veloq 上开始一次活动”，或者最近的一种运动 |
| 小组件按钮 | 摘要，中号及以上 | 摘要，中号和大号 |

## 录制时在应用外

Android 上的录制有一条通知，显示计时、距离、平均速度和路线轨迹，还有暂停、分圈和结束按钮。iPhone 有实时活动和灵动岛，显示计时、距离、速度和轨迹，iOS 17 及更新版本上还有暂停按钮。iPad 没有实时活动。Veloq 还会发的其他通知，见[通知](../notifications/)。
