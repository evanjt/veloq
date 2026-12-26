---
title: 通知
description: Veloq 可以发送的消息，如何开启，以及哪些完全不需要服务器。
sidebar:
  order: 7
translatedFrom: 9a6b15eca663fc088a02ec6a4f9194a01e5c5f56
claims:
  - says: The plan reminder is one notification a day for the next 14 days, none for an empty day.
    proof: src/features/settings/lib/planReminder/planReminder.ts
  - says: Finish on the Android notification of a strength workout stops it and opens its review, as Finish on the workout screen does.
    proof: src/features/recording/lib/endStrengthSession.ts
  - says: Activity notifications need a library with a source that announces a new activity, and a personal API key, files only and the demo have none.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/library/capabilities.rs
  - says: The switch is off until the athlete turns it on, and the first time shows a privacy notice.
    proof: src/i18n/locales/en-GB.json#privacyHint
  - says: Recording, interrupted-recording and rest-over notifications need only the phone's own permission.
    proof: src/features/recording/lib/liveActivity/restAlert.ts
  - says: Personal bests, faster than usual, slower than usual, fitness milestones and strength sessions have their own switches.
    proof: src/i18n/locales/en-GB.json#strengthSession
  - says: Faster and slower than usual compare the activity with the three efforts before it in its direction, none older than a number of days.
    proof: modules/veloqrs/rust/veloqrs/src/stats/trend.rs#TREND_REACH_DAYS
---

Veloq 会发几种通知。大多数都可以关掉，有几种甚至完全不需要我们这边参与。

## 开启活动通知

打开 **{{label navigation.settings}}**，然后在 **{{label settings.groupCollects}}** 下点 **{{label notifications.settings.title}}**。

{{walk settings-notifications}}

选择 **{{label notifications.settings.enable}}**。如果数据源会推送，会先出现隐私说明，随后手机会询问它自己的权限。另外还有六个开关：**{{label notifications.settings.sectionPr}}**、**{{label notifications.settings.fasterThanUsual}}**、**{{label notifications.settings.fitnessMilestone}}**、**{{label notifications.settings.slowerThanUsual}}**、**{{label notifications.settings.newSection}}** 和 **{{label notifications.settings.strengthSession}}**，用来选择哪些发现值得发一条消息。关掉的类型会退回为普通的活动条目。

比平时更快和比平时更慢，是把这次活动与同一路线或路段、同一方向上之前的三次骑行或跑步做比较。比这次活动早了 {{fact routes.trendReachDays}} 天以上的那次不计入，所以长时间休息后的活动，如果剩下的可比较次数不到三次，就不会发这类消息。

通知需要通过 OAuth 登录的 intervals.icu，或者 Garmin 连接。个人 API 密钥、仅文件资料库和演示模式都不支持，屏幕上会告诉你属于哪一种。

## 不需要开关的通知

这些只需要手机自己的权限，也不涉及任何服务器：

- **录制进行中。** 录制时，Android 上是通知，iPhone 上是实时活动。点它就能回到录制界面。在 Android 上，活动有暂停、分圈和结束，力量训练有结束，点它会停止训练并打开回顾。
- **录制被中断。** 如果 Android 在活动中关闭了 Veloq，会有一条通知提示你继续。
- **休息结束。** 在力量训练中，一次休息结束时会提醒你，并带上下一组。
- **今天的计划。** 每天的计划提醒，在你到 **{{label planReminder.pageTitle}}** 页面打开 **{{label planReminder.switch}}** 之前都是关的。它列出当天计划的训练和比赛，空的一天什么也不说。手机里存着接下来 14 天的提醒，所以你 14 天不打开 Veloq，提醒就会停下，直到你再次打开。它出现在 **{{label planReminder.channelName}}** 下。更多内容见[安排你的训练](../../fitness/planning/)。

## 发一条通知需要发送什么

发送活动通知时，手机的推送令牌、你的运动员 ID 和手机生成的一个密钥会在我们的服务器上保存一段有限的时间。推送里带的是事件类型和用该密钥加密的 ID，绝不是那句话本身。负责投递的公司只能看到发出了一条通知，看不到是发给谁的，也看不到是哪次活动。那句话是在手机上根据你自己的资料库生成的。完整说明见[通知及其发送的内容](../advanced/notification-payloads/)。
