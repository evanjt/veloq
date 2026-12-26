---
title: 恢复录制
description: 录制进行中多久保存一次，手机在骑行途中关掉 Veloq 时会发生什么，以及活动怎么回来。
sidebar:
  order: 2
translatedFrom: 64fa1774c2f0085fe630be4ef1b66cce237b231b
claims:
  - says: A recording in progress is written to the phone on a timer, on each status change and each lap, and when the app leaves the screen.
    proof: src/features/recording/lib/recordingSession.ts#armBackups
  - says: Where a timer cannot run in the background, each location batch, or indoors each sensor notification, writes the backup instead.
    proof: src/features/recording/lib/backgroundLocation.ts
  - says: The interval between backups is a constant.
    proof: src/features/recording/lib/constants.ts#BACKUP_INTERVAL_MS
  - says: The offer to resume is a card on the record screen, made only there, and only to a signed-in athlete.
    proof: src/features/recording/lib/interruptedRecording.ts#promptInterruptedRecording
  - says: A backup of an activity the library already holds is deleted instead of offered.
    proof: src/features/recording/lib/interruptedRecording.ts#promptInterruptedRecording
  - says: Later leaves the backup and its notice in place, so the next visit offers the activity again.
    proof: src/features/recording/lib/interruptedRecording.ts#promptInterruptedRecording
  - says: A restored activity comes back paused, with the time since the last save credited as paused time.
    proof: src/features/recording/lib/restoreRecordingBackup.ts#restoreRecordingBackup
  - says: An activity that auto-pause paused stays auto-paused, and resumes when the rider sets off.
    proof: src/features/recording/lib/restoreRecordingBackup.ts#restoreRecordingBackup
  - says: A headless location batch keeps a recording activity recording.
    proof: src/features/recording/lib/restoreRecordingBackup.ts#restoreRecordingBackup
  - says: Android shows a notification on the Interrupted recordings channel, and the iPhone card says recording stopped once it goes stale.
    proof: src/features/recording/lib/recordingNotification.ts
  - says: The iPhone card goes stale after a fixed time without a refresh.
    proof: src/features/recording/lib/constants.ts#LIVE_ACTIVITY_STALE_MS
  - says: After a stop the iPhone card stays on the lock screen for a fixed time with the final figures.
    proof: src/features/recording/lib/constants.ts#LIVE_ACTIVITY_ENDED_DISMISS_MS
  - says: Signing out stops an activity and holds it for the athlete who recorded it, and it reopens only for that athlete.
    proof: src/features/recording/lib/holdRecordingOnSignOut.ts#holdRecordingOnSignOut
---

手机随时可能关掉一个应用：省电模式、来电、内存紧张。Veloq 会一边录制一边写下记录，这样出现这种情况时，活动不会丢。

## 写了什么，什么时候写

录制时，Veloq 会把活动保存到手机上：

- 每 {{fact recording.backupSeconds}} 秒一次，
- 每次状态变化时，也就是暂停、恢复或停止，
- 每记一圈时，
- 还有应用离开屏幕时。

屏幕停了，计时器也会停。不在前台时，定位服务每送来一批位置就写一次备份，在室内则是每个传感器读数写一次。所以只要写入成功，被关掉最多损失一个间隔的活动。如果写入失败，录制界面会说明，因为从那时起，应用被关掉就会丢失上一次成功写入之后的所有内容。

间隔是 {{fact recording.backupSeconds}} 秒，因为 iOS 只给应用在离开屏幕后很短的时间来完成工作。

{{diagram interrupted-ride-returns}}

## 活动怎么还给你

下次你打开 **录制界面**，而且只在那里，地图上方会出现一张卡片问 **{{label recording.resumePrevious}}**，并说明这个活动是什么时候开始的、有多少移动时间。它是卡片而不是弹窗，所以你考虑时界面照样能用。你有这些选择：

- **{{label recording.controls.resume}}**，打开这个活动。
- **{{label recording.resumeLater}}**，关掉这个问题，保留活动。下次启动会再问。
- **{{label recording.discard}}**，删除备份。

Veloq 只在你已登录、且没有其他录制正在进行时才会问。如果资料库里已经有这个活动的备份，也就是说活动在应用关闭前确实保存了，那个备份会被直接删除，而不是拿来问你。

## 它以什么状态回来

活动回来时是 **暂停** 的，从上次保存到现在的时间算作暂停时间，所以这段空档不会加进你的移动时间。有两种情况不同：

- 被 **自动暂停** 暂停的活动，仍然处于自动暂停，在你出发时恢复，和原来一样。
- 当 Android 重新启动 Veloq 只是为了送来一批位置时，原本在录制的活动会继续录制。你当时正在移动，而且这些位置带着它们自己的时间。

按下 **{{label recording.controls.resume}}** 会继续同一个活动，圈、数据字段和你正在跟随的路线都和之前一样。

## 在应用外面告诉你

- **Android。** 如果系统杀掉了进程，**{{label recording.interruptedNotice.channel}}** 渠道里会出现一条通知，写着 **{{label recording.interruptedNotice.title}}**，点它就会恢复。
- **iPhone。** Veloq 还活着时，实时活动每 {{fact recording.liveActivityRefreshSeconds}} 秒刷新一次。如果 {{fact recording.liveActivityStaleSeconds}} 秒都没有刷新，卡片会停掉它的时钟。对于 GPS 活动，定位更新会让 Veloq 保持唤醒，卡片上显示 **{{label recording.interruptedNotice.card}}**。对于室内活动，手机锁屏后，Veloq 在录制时可能被挂起，所以卡片显示 **{{label recording.interruptedNotice.cardPaused}}**，只说它的更新暂停了。力量训练的卡片从不说录制停止了，因为引擎留着这次训练：它保留这个动作和下一组，只去掉休息倒计时。一张什么也不说的卡片，会让你跑去一个其实一直在录制的应用，所以留的余量很宽。
- 在 iPhone 上停止一个活动后，卡片会在锁屏上保留最终数字，最长 {{fact recording.liveActivityEndedMinutes}} 分钟，显示 **{{label recording.endedCard}}**。

## 骑行途中退出登录

活动属于开始它的那位运动员。如果你在活动中途退出登录，Veloq 会停止它，并为那位运动员保留。只有那位运动员再次登录后才会再问，绝不会给别的账号。
