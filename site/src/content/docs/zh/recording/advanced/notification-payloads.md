---
title: 通知及其发送的内容
description: Veloq 能发出哪些通知，哪些资料库可以收到，一条通知的那句话是怎么选的，以及生成通知时有什么内容离开手机。
sidebar:
  order: 4
translatedFrom: b0585f916a2ec30018ccb43de0de7a857e8ac7cd
claims:
  - says: A library that is signed in to intervals.icu with OAuth gets pushes from a server, and a Garmin library has local alerts only, when the phone itself pulls an activity.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/library/capabilities.rs
  - says: A library signed in by a personal API key, a files-only library and the demo have no activity notifications.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/library/capabilities.rs
  - says: An activity the phone pulls itself is announced only when it started recently.
    proof: modules/veloqrs/rust/veloqrs/src/push/pulled.rs#ANNOUNCE_WITHIN
  - says: Each activity alerts once, and a later finding replaces the entry only while it is still in the tray, without a sound.
    proof: modules/veloqrs/rust/veloqrs/src/push/runs.rs#posts_again
  - says: The sentence is built on the phone, and the first of the achievements that holds is used.
    proof: modules/veloqrs/rust/veloqrs/src/notifications.rs#pick_highlight
  - says: A slower or faster finding against usual compares the activity's own time with its usual on that route or section and claims nothing inside a dead band.
    proof: modules/veloqrs/rust/veloqrs/src/stats/trend.rs#gap_to_usual
  - says: The usual counts only efforts within a number of days before the activity, and with fewer than three of them there is no finding.
    proof: modules/veloqrs/rust/veloqrs/src/stats/trend.rs#TREND_REACH_DAYS
  - says: A section counts as found by an activity only when it was cut within a window after the activity arrived.
    proof: modules/veloqrs/rust/veloqrs/src/notifications/pooled.rs#NEW_SECTION_WINDOW_SECS
  - says: The body is cut to a number of characters, and a place name to a smaller number.
    proof: modules/veloqrs/rust/veloqrs/src/notifications.rs#NOTIFICATION_BODY_MAX
  - says: A strength session says which muscles it worked, whatever the two switches say.
    proof: modules/veloqrs/rust/veloqrs/src/notifications.rs
  - says: A fitness step counts only when FTP rises by at least a number of watts over a trailing window, on the first activity of the day it first holds.
    proof: modules/veloqrs/rust/veloqrs/src/notifications/pooled.rs#MIN_FTP_STEP_WATTS
  - says: A second alert for one activity is posted only when it says something new.
    proof: modules/veloqrs/rust/veloqrs/src/push/runs.rs#posts_again
  - says: The server keeps the athlete id, platform and push token for a limited time, and at most a number of devices for each athlete.
    proof: oauth-proxy/src/devices.ts#DEVICE_TOKEN_TTL_SECONDS
  - says: The push carries the event type, the athlete id and the activity id, and nothing else.
    proof: oauth-proxy/src/pushMessages.ts#pushDataFor
  - says: For a phone that registered a push key, the server seals those fields under it, and the phone opens them.
    proof: modules/veloqrs/rust/veloqrs/src/push/sealed.rs#open_sealed
  - says: Once the phone has opened a sealed push, it refuses a plain activity push until it next registers.
    proof: modules/veloqrs/rust/veloqrs/src/push/sealed.rs#read_push
  - says: The phone makes the push key and keeps it in its own secure storage.
    proof: src/shared/app/pushKey.ts#ensurePushKey
  - says: The server remembers an event it has handled, so a repeat is not pushed twice.
    proof: oauth-proxy/src/webhook.ts
  - says: Fitness, wellness, achievement and settings events sync quietly and show nothing.
    proof: oauth-proxy/src/webhook.ts
  - says: On an iPhone a notification extension rewrites the plain push into the sentence.
    proof: push/ios/VeloqPushExtension/NotificationService.swift
  - says: On an iPhone signed out of Veloq the plain line stands and a tap opens the app, not the activity.
    proof: push/ios/VeloqPushExtension/NotificationService.swift#fallback
---

Veloq 的通知是在手机上根据你自己的资料库生成的，负责投递的服务器看不到通知里写了什么。这一页列出通知的种类、哪些资料库能收到、一句话是怎么选出来的，以及有什么内容会离开手机。

## 通知的种类

| 种类                             | 何时                              | 需要 Veloq 的开关      | 是否涉及服务器                                |
| -------------------------------- | --------------------------------- | --------------------------- | ---------------------------------------------- |
| 新活动                     | 有活动到达                    | 需要                         | 用 intervals.icu OAuth 时涉及。用 Garmin 时不涉及 |
| 正在录制                    | 你正在录制                 | 只需手机的权限 | 不涉及                                             |
| 录制被中断                    | Android 在骑行中途关闭了应用   | 只需手机的权限 | 不涉及                                             |
| 休息结束                      | 力量训练里一次休息结束 | 只需手机的权限 | 不涉及                                             |
| 已链接的浏览器请求连接 | 已配对的浏览器唤醒手机  | 有它自己的流程             | 涉及，使用不透明的 id                         |

## 哪些资料库能收到活动通知

- **通过 OAuth 连接的 intervals.icu。** 由服务器通知手机，所以即使 Veloq 关着，手机也能收到。
- **Garmin 连接。** 只在本地：没有令牌离开手机。手机自己拉取活动时才会通知你有新活动，这发生在应用打开期间。应用关着时它不会轮询。只有在最近 {{fact recording.pulledRideHours}} 小时内开始的活动才算，因为第一次拉取会回溯好几个月，那些活动是历史，不是新闻。
- **通过个人 API 密钥连接的 intervals.icu。** 没有。应用会说：“{{label notifications.settings.requiresOAuth}}”
- **只有文件。** 没有。“{{label notifications.settings.requiresRideSource}}”
- **Apple Health、Health Connect。** 它们自己没有。如果旁边有能发通知的来源，那么最近 {{fact recording.pulledRideHours}} 小时内的健康训练，在启动或回到应用读取时，也会被通知。
- **演示模式。** 没有。

## 打开通知

打开 **{{label navigation.settings}}**，再进入 **{{label notifications.settings.title}}**，选择 **{{label notifications.settings.enable}}**。如果来源会推送，会先出现隐私说明，你用 **{{label notifications.privacy.accept}}** 接受，然后手机再问它自己的权限。另外五个开关，**{{label notifications.settings.sectionPr}}**、**{{label notifications.settings.fasterThanUsual}}**、**{{label notifications.settings.fitnessMilestone}}**、**{{label notifications.settings.slowerThanUsual}}** 和 **{{label notifications.settings.strengthSession}}**，默认都是开着的。

## 那一句话是怎么选出来的

Veloq 对这个活动从上往下看下面的列表，用第一条成立的。双大括号里的词，代表 Veloq 会填入的名称或时间。

1. 一条有名字的路线上的纪录：“{{label notifications.activityBody.routePr}}”，如果知道快了多少，会一并写上。
2. 一个路段上的纪录：“{{label notifications.activityBody.sectionPr}}”。
3. 多个路段上的纪录：“{{label notifications.activityBody.sectionPrMany}}”。
4. 一条没有名字的路线上的纪录：“{{label notifications.activityBody.routePrUnnamed}}”。
5. 体能里程碑。
6. 在有名字的路线上比平时快：“{{label notifications.activityBody.fasterOnRoute}}”。
7. 在其中一些路段上比平时快：“{{label notifications.activityBody.sectionSummarySlower}}”。
8. 在有名字的路线上比平时慢，其次是在有名字的路段上：“{{label notifications.activityBody.slowerOnRoute}}”，“{{label notifications.activityBody.slowerOnSection}}”。
9. 这个活动发现的路段：“{{label notifications.activityBody.newSection}}”。
10. 否则就是普通的“{{label notifications.activityRecorded.title}}”，下面是活动名称。

第 1 到 4 条需要打开 **{{label notifications.settings.sectionPr}}**，第 6 条和第 7 条里“更快”的计数需要打开 **{{label notifications.settings.fasterThanUsual}}**，第 8 条和第 7 条里“更慢”的计数需要打开 **{{label notifications.settings.slowerThanUsual}}**，第 9 条需要打开 **{{label notifications.settings.newSection}}**，开关关着的那一条会被跳过，换下一条。力量训练的肌肉那一条，需要打开 **{{label notifications.settings.strengthSession}}**。路线或路段上的“平时”，是这次活动之前同一方向上最近三次成绩的中位数，不计比这次活动早了超过 {{fact routes.trendReachDays}} 天的成绩，然后拿这次活动自己的用时去比较。如果这样的成绩不足三次，就没有“平时”，也就没有相关的那一条：在平时的 {{fact recording.notificationUsualDeadbandPercent}} % 以内，或者相差不到一秒的变化，什么也不会说。第 7 条要求在两个或更多路段里至少有一个更快，所以不会写出“7 个里有 0 个”这样的话。空间够的时候，同样的计数会跟在其他任何一条后面，比如“{{label notifications.activityBody.sectionPr}} · {{label notifications.activityBody.sectionSummary}}”。如果引擎在活动到达后 {{fact recording.newSectionMinutes}} 分钟内切出了一个路段，并且经过它的其他所有活动都比这早到了至少同样长的时间，这个路段就算是这次活动发现的。标题是 **{{label notifications.activityPr.title}}**、**{{label notifications.activityFaster.title}}** 和 **{{label notifications.activityRecorded.title}}**。正文会截到 {{fact recording.notificationBodyMax}} 个字符，因为这大约是 Android 锁屏折叠这一行之前能显示的长度，里面的路线或路段名称截到 {{fact recording.notificationPlaceMax}}，正文会超出时则更少。路线匹配关闭时，没有路线或路段相关的条目。

力量训练不管那两个开关怎么设，都会说 **{{label notifications.activityBody.strengthMuscles}}**。

### 里程碑

- **FTP** 在过去三十天里至少上升 {{fact recording.notificationFtpWatts}} W（默认值，可以修改）时计入。它只说一次，在这个上升首次成立的那一天的第一个活动上，所以当天的第二个活动不会重复。
- **跑步和游泳配速**，计入的是让趋势变好的那一天的读数，要超出趋势表的死区。同样，只有当天的第一次跑步或游泳可以带上它。

### 每个活动只提醒一次

每个活动只提醒一次。在 Android 上，如果 Veloq 发现了新的内容，比如普通条目发出之后才找到的纪录，它会在条目还留在通知栏时更新它，不发出声音。完全相同的条目绝不会发两次，所以你划掉的条目不会回来。在 iPhone 上，条目被划掉之后又有新内容出现时会怎样，目前还没有验证过，所以这一页对此不做承诺。

## 什么会离开手机

{{diagram alert-is-posted}}

对于会推送的资料库，手机会把 **推送令牌、平台、运动员 id 和一个推送密钥** 交给服务器，推送密钥是手机生成一次、存在它自己的安全存储里的随机密钥。服务器把它们保存 {{fact recording.deviceTokenDays}} 天，在应用打开时，过了一半时间就续期一次，每位运动员最多保留 {{fact recording.devicesPerAthlete}} 台设备。

当 intervals.icu 把一个活动告诉服务器时，服务器发给手机的是事件名称、运动员 id 和活动 id，用手机的推送密钥加密封好，并附上发送时间，在 iPhone 上还有普通那一行的标题和正文。消息经过 Expo，再经过 Apple 或 Google，它们能看到有一条消息发出、发送时间和大小，但看不到发给谁，也看不到是哪个活动。密钥在服务器手里，所以这些 id 对递送消息的公司是隐藏的，对服务器则不是。运行的版本太旧、没有发送过密钥的手机，收到的字段是不加密的。服务器会记住处理过的事件几分钟，所以重复的事件不会被推送两次。**那句话本身从不存放在服务器上。**

手机自己打开加密的字段。在它的密钥下打不开的消息，不会被处理：Android 对它什么也不发，iPhone 则显示服务器的普通那一行，不拉取任何内容，也没有可以打开的活动。手机一旦打开过一条加密的推送，之后带着不加密 id 到达的推送也会同样处理，因为任何拿到推送令牌和运动员 id 的人都可以发这样一条。这种情况持续到手机下次向服务器注册为止，所以服务器丢了密钥，也不会让手机一直沉默。

- **iPhone。** 服务器发的是一条普通的“Activity Recorded”，手机上的通知扩展会打开加密的字段，把它改写成那句话，即使你强制退出了应用也可以。如果改写失败，就保留普通那一行。手机重启后还没解锁，读不到它的推送密钥，所以会显示普通那一行。如果手机已退出 Veloq 的登录，普通那一行发出时不带它所指的活动，所以点一下会打开应用，而不是打开一个资料库里没有的活动。
- **Android。** 一条静默推送会唤醒一个工作进程，由它生成文字。旧版本做的、没有凭据的注册，会收到一条可见的推送。强制停止之后，Android 在应用再次被打开之前什么也不会送达。
- **体能、健康状况、成就和设置事件** 会悄悄同步，不显示任何内容。
- **关闭通知** 会删除令牌。如果连不上服务器，应用会告诉你，而且这条记录无论如何都会在 {{fact recording.deviceTokenDays}} 天后失效。

手机还会向 Expo 要一个推送令牌。Veloq 还没有端到端地检查过 iPhone 这一侧，一次上传在 iPhone 上可能会出现两条通知。
