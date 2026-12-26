---
title: 权限
description: Veloq 向手机要的每一项权限，什么时候要，以及没有它时 Veloq 能做什么。
sidebar:
  order: 4
translatedFrom: cb12437316414079ad3f8146a965fc3b4d644c1f
claims:
  - says: Veloq installs on iOS and Android versions from a floor set in the build.
    proof: app.json#deploymentTarget
  - says: The iPhone prompts say why each permission is asked, and the camera, local network, Face ID and Bluetooth reasons are the app's own words.
    proof: src/plugins/nativeStrings.js#INFO_PLIST_STRINGS
  - says: The Android build declares location, a location foreground service, network state, notifications, vibration and Health Connect reads, and blocks audio recording, drawing over other apps and the old storage permissions.
    proof: app.json#blockedPermissions
  - says: Calendar writing and activity writing on intervals.icu are asked together, on the Keep my plan in step switch's own tap, and sign-in asks for read access only.
    proof: src/features/settings/components/PlanExchangeGroup.tsx
  - says: Android 12 and later scan for Bluetooth sensors with no location grant, and the older Bluetooth permissions stop at Android 11.
    proof: src/plugins/with-android-bluetooth.js#configureManifest
  - says: The Always location prompt is asked once, on iPhone only, after an activity started from a quick-start surface is running.
    proof: src/features/recording/hooks/useAlwaysLocationPrompt.ts#useAlwaysLocationPrompt
  - says: An Android recording is a foreground service on the foreground grant alone, with no background location.
    proof: src/features/recording/hooks/useAlwaysLocationPrompt.ts
  - says: Health Connect reads are the twelve permissions the manifest declares.
    proof: src/plugins/with-android-health-connect.js
  - says: The Apple Health entitlement is read only.
    proof: src/plugins/with-ios-health.js
  - says: The camera scans the QR code of a Nextcloud app password and a link code.
    proof: src/features/settings/components/LinkedDevices.tsx#QrScanner
  - says: Face ID, Touch ID, a fingerprint or the phone's PIN is asked before the recovery key is shown, and to open Veloq when App lock is on.
    proof: src/shared/app/deviceAuthentication.ts
---

Veloq 在某个功能需要权限的那一刻才去要，而不是在启动时，你拒绝的那些，它照样能用，除非表格里写明了哪些会停下。

Veloq 在 iPhone 上需要 {{fact os.iosMin}} 及以上，在 Android 上需要 {{fact os.androidMin}} 及以上。

| 权限 | iPhone | Android | 什么时候要 |
|---|---|---|---|
| 位置 | 使用期间。“始终”只会问一次，用于从 Siri、控制中心或小组件启动 | 使用期间 | 你开始录制，或者在地图上要看自己的位置 |
| 蓝牙 | 要 | 扫描和连接 | 你配对传感器 |
| 相机 | 要 | 要 | 你扫描 Nextcloud 应用密码，或者你要连接的电脑的代码 |
| 通知 | 要 | 要 | 你打开通知 |
| 健康 | Apple Health，只读 | Health Connect，只读 | 你把它加为数据源 |
| 本地网络 | 要 | 不会问 | 你网络里的电脑找到你的手机来连接 |
| Face ID、指纹或 PIN | Face ID 或 Touch ID，否则用锁屏密码 | 指纹或 PIN | 你显示恢复密钥，或者开着应用锁打开 Veloq。没有设锁的手机什么都不会问 |

较新的 iPhone 还可以在主屏幕上要求任何应用都用 Face ID 打开。那是手机自己的锁，和 Veloq 的[应用锁](../../../backup-and-privacy/app-lock/)是分开的。

## intervals.icu

这是你 intervals.icu 账号上的权限，不是手机上的。用 OAuth 登录时，只会请求活动、健康数据、日历和设置的读取权限，别的都不要。

| 权限 | 什么时候要 | 用来做什么 |
|---|---|---|
| 活动写入 | 你的第一次录制，或下面这个开关 | 上传录制，以及发送配对 |
| 日历写入 | 打开 **{{label planExchange.switch}}** | 发送你自己的计划条目和修改 |

这两项在同一页里一起请求，由开关自己的那一点触发。拒绝日历写入，开关就保持关闭。拒绝活动写入，条目照样发送，配对则留在 Veloq 里。个人 API 密钥已经同时拥有这两项，不会显示这一页。参见[交换计划](../../../sources/exchanging-plans/)。

## 位置

录制用它来画你的轨迹，地图用它来显示你在哪里。在 iPhone 上，**始终**是可选的，只在你从快速启动入口开始的活动已经在运行之后问一次。如果你拒绝，在应用里开始的每一次活动仍然会按“使用期间”的授权录制。

Veloq 在 Android 上没有后台位置。录制是一个前台服务，活动进行期间会一直显示一条通知，它只靠前台授权运行。

## 蓝牙

Veloq 连接心率、功率和踏频传感器。在 Android 12 及更高版本上，扫描不需要位置授权。在 Android 11 及更早版本上，Veloq 使用旧的蓝牙权限，只为这些版本声明，适用的是 Android 自己对它们的规则。没有蓝牙硬件的手机照样能运行 Veloq，传感器界面会这么说。

## 相机

只用于两种代码：设置 WebDAV 备份时的 Nextcloud 应用密码二维码，以及连接电脑时那台电脑的代码。它不录声音。

## 健康

在 iPhone 上，Veloq 从 Apple Health 读取锻炼记录，包括路线、心率、功率、踏频、速度和距离，打开健康数据后还有静息心率、心率变异性、睡眠、体重和步数。在 Android 上，Health Connect 通过 Veloq 声明的读取权限给出同样的内容：运动及其路线、心率、功率、速度、距离、爬升、静息心率、心率变异性、睡眠、体重和更早的历史。Veloq 会请求读取其中任何一个，不声明任何写入。

## Veloq 要求 Android 不给的权限

Veloq 屏蔽了录音、覆盖在其他应用上层显示，以及读写共享存储的权限。Veloq 能读到你选的文件，靠的是手机自己的文件选择器。

## 本地网络和恢复密钥

同一网络里的电脑通过本地网络找到你的手机，iOS 会先问你。恢复密钥要等手机自己的锁确认是你本人之后才显示，前提是设了锁。
