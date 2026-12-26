---
title: 用数据线连接的 Garmin 手表
description: 直接从接在 Android 手机上的 Garmin 手表读取活动，每条提示是什么意思，以及它做不到什么。
sidebar:
  order: 4
translatedFrom: fb3b09860c309c4b0d2b4db0814d61ab3181f45d
claims:
  - says: Watch import is an experimental feature, off until turned on, and Android only.
    proof: src/features/settings/lib/experimentalFeatures.ts#EXPERIMENTAL_FEATURES
  - says: Veloq reads the watch and never writes to it.
    proof: src/features/settings/components/WatchImportPage.tsx
  - says: The watch screen says one line for each state of the watch, and offers the action that state allows.
    proof: src/features/settings/lib/watchImportLines.ts#watchImportAction
  - says: A watch that stays getting ready past the limit gets a line that says how to reseat it.
    proof: src/features/settings/lib/watchImportLines.ts#PREPARING_SLOW_MS
  - says: A read keeps going with Veloq closed or the screen left, and Cancel stops it after the file in hand.
    proof: modules/veloq-usb-watch/android/src/main/java/com/veloq/usbwatch/WatchReadService.kt
  - says: With the feature off, a listed watch posts one offer in the notification panel, and the phone's device list is the only thing read.
    proof: src/features/settings/lib/notifications/watchCableNotice.ts
  - says: The watch mark in the title bar shows while the feature is on, outside demo, on Android, with a watch on the cable.
    proof: src/shared/ui/WatchCableHeaderItem.tsx
  - says: The watch screen lists the files the library lacks, and counts those it probably holds already.
    proof: src/features/settings/lib/watchImport.ts#splitWatchAnswers
---

Garmin 手表可以通过充电线把活动文件交给手机。Veloq 读取它们，保留资料库里没有的那些，而且不需要手表先同步到任何地方。它适合那次从没传到 Garmin Connect 的跑步，也适合没有信号的旅途。

## 你需要什么

- 一部 Android 手机，以及手表自带的数据线；手机接口不同的话还要一个转接头
- USB 模式设为**手机**或 **MTP** 的 Garmin 手表，不要用大容量存储模式
- 功能已打开：在设置的 **{{label about.developer}}** 组里打开 **{{label experimental.title}}**，再打开 **{{label experimental.usbWatch.title}}**

完全没有账号时，第一个界面有一行 **{{label login.startWatch}}**，可以通过数据线带入手表里的活动。{{label login.watchBrings}}

它是预览版，所以在你打开之前一直是关闭的。功能关闭、插着 Garmin 手表时，通知面板会提示一次，点一下就会打开功能并进入手表界面。这个提示只读手机自己的已连接设备列表，不读别的。

## 读取手表

把手表接上。手表在线上时，标题栏会出现一个手表标记，点它会打开手表界面，标题是 **{{label watchImport.title}}**。

{{walk watch-import}}

第一次先在手表上保存活动，并让它先同步，然后点 **{{label watchImport.action.connect}}**。Android 会询问是否允许 Veloq 使用这个设备。随后 Veloq 读取手表的文件列表，排除资料库已有的，把其余的显示在 **{{label watchImport.listTitle}}** 下。选几个，或者全选，Veloq 就会把它们复制过来，并像其他文件一样导入。

手表可能要最多 {{fact watch.gettingReadySeconds}} 秒才准备好，所以动手折腾之前先给它一分钟。

你离开界面或关闭 Veloq，读取也会继续。已经复制的文件会保留，所以数据线拔到一半，只损失正在复制的那个文件。**{{label watchImport.action.cancel}}** 会在当前文件完成后停止。

## 每条提示是什么意思

| 界面显示 | 意思 | 怎么做 |
|---|---|---|
| {{label watchImport.line.absent}} | 线上没有手机能识别的设备。 | 检查数据线是否能传数据，而不只是充电。 |
| {{label watchImport.line.preparing}} | 手表正在向手机开放。 | 等一等。 |
| {{label watchImport.line.preparingSlow}} | 它没有及时响应。 | 照提示做：重新插线，并检查手表的 USB 模式。 |
| {{label watchImport.line.needsTap}} | Android 还没有放 Veloq 进去。 | 点 {{label watchImport.action.connect}} 并允许。 |
| {{label watchImport.line.busy}} | 手表在用自己的存储，比如正在保存活动。 | 等一等，再试一次。 |
| {{label watchImport.line.ready}} | 一切就绪。 | 点 {{label watchImport.action.read}}。 |
| {{label watchImport.line.finished}} | 你要的文件已经复制过来了。 | 拔线，或者再读一次。 |
| {{label watchImport.line.stalled}} | 手表在读取中途没有响应了。 | 重新插线，再试一次。 |
| {{label watchImport.line.unsupported}} | Veloq 无法与这块手表通信。 | 把它的 USB 模式设为手机或 MTP。 |
| {{label watchImport.line.off}} | 连续两次出错，所以功能自己关闭了。 | 准备好再试时，点 {{label watchImport.action.turnOn}}。 |

## 安全

Veloq 只从你的手表读取。它不会往手表写任何东西，也不会删除任何东西。

不过，任何到手表的 USB 连接都可能让它重启，或结束正在进行的录制，不管另一端是什么。接上之前，先保存活动并同步手表。

## 它做不到什么

- 在 iPhone 上不能用。
- 它连不上在手机看来是一个磁盘的手表。请改把手表设为手机模式或 MTP 模式。
- 它读取的是活动。睡眠和心率变异性可能已经不在手表里了，所以这些来自你的 Garmin 密钥或别的数据源，而不是数据线。

手表里有的活动，会在它的 **{{label activity.places.title}}** 列表中显示为 **{{label activity.places.watch.name}}**，见[活动详情](../../activities-and-the-map/inside-an-activity/)。Garmin 的其他途径见 [Garmin](../garmin/)。
