---
title: 应用锁
description: 应用锁能挡住什么、挡不住什么，以及怎么打开它。
sidebar:
  order: 10
translatedFrom: 5d68c35dbb147de0a785473d1eacc38f271d8732
claims:
  - says: App lock asks the phone's own unlock, and Veloq keeps no passcode of its own.
    proof: src/shared/app/deviceAuthentication.ts#appUnlock
  - says: Turning the lock on or off, or choosing a longer time away, asks for the unlock first, and a refusal changes nothing.
    proof: src/features/settings/components/AppLockSection.tsx#AppLockSection
  - says: The lock is a cover over the screens. The library file is plain SQLite and is not encrypted by the app.
    proof: modules/veloqrs/rust/veloqrs/Cargo.toml
  - says: The recorder is never covered, so a recording can be paused and saved while Veloq is locked.
    proof: src/shared/app/appLock.ts#lockCovers
  - says: A linked computer or browser can read while Veloq is locked, and cannot write until it is unlocked.
    proof: src/shared/app/appLock.ts#isFrontUnlocked
  - says: On Android 12 and older the lock blocks screenshots of Veloq while it is on.
    proof: modules/veloq-app-lock/android/src/main/java/com/veloq/applock/PictureRule.kt#pictureRule
  - says: With no screen lock set, the library and the recovery key are open to anyone holding the phone.
    proof: src/features/settings/hooks/useScreenLock.ts#useScreenLock
  - says: The storage note and the recovery key screen say whether the phone has a screen lock, and say nothing when the lock cannot be read.
    proof: src/features/settings/components/StorageStatsPanel.tsx#DeviceLockLine
---

应用锁会在你打开 Veloq 时要求刷脸、指纹或手机的密码。它默认关闭，Veloq 里没有任何地方催你打开。

## 打开它

打开 **{{label settings.title}}**，然后在 **{{label settings.groupKeeps}}** 下打开 **{{label appLock.settings.title}}**。打开 **{{label appLock.settings.switch}}**。

{{walk settings-app-lock}}

手机会先确认是你本人。关闭它，或者选一个更长的离开时间，也会再问一次。如果你拒绝，什么都不会改变。没有设置屏幕锁的手机用不了它：请先设置密码、PIN 或图案。

你可以选择 Veloq 在后台待多久之后再次询问：每次回到应用都问，或者过 1、5、15 分钟后再问。默认是 1 分钟。关闭应用后再打开，总是会问。

## 它能挡住什么

别人拿着你已解锁的手机，也没法翻看 Veloq。界面会被遮住，应用切换器里 Veloq 的画面也一样。

## 它挡不住什么

- **文件。** 它遮住的是界面，不会给手机上的资料库加密。
- **录制。** 录制界面从不被遮住。你不用解锁，就能暂停、结束并保存一次活动。传感器和存储的设置仍然要等解锁。
- **小组件和通知。** 它们显示的是你为它们选好的内容。
- **已连接的电脑和浏览器。** 它们仍然可以读取。在你解锁 Veloq 之前，它们改不了任何东西。
- **Android 12 及更早版本的截屏。** 应用锁开着时，手机没法截取 Veloq 的画面。更新的 Android 版本不受影响。

## 手机的锁和资料库

Veloq 不会给资料库文件加密。能把它挡在拿到手机的人之外的，是你手机的屏幕锁。**{{label settings.storage}}** 里存储条下面的说明会告诉你属于哪种情况。

没有设置屏幕锁时，拿着手机的人都能打开 Veloq 读到资料库。他们还能显示恢复密钥，而这一步不会问任何东西。设置一个密码、PIN 或图案，就能挡住这一点。

这把锁挡不住这些情况：

- **已获取 root 权限的手机**，或者拥有和 Veloq 同等权限的软件。
- **以 Veloq 身份运行的软件。** 它能读到 Veloq 能读到的一切。
- **特殊设备**，用在自上次重启后解锁过的手机上。

## iPhone 自带的锁

较新的 iPhone 还可以在主屏幕上要求任何应用都用 Face ID 打开。那把锁和这里的应用锁是分开的。它还会让应用的内容不出现在通知预览里，Apple 的指南 [锁定或隐藏 App](https://support.apple.com/guide/iphone/lock-or-hide-an-app-iph00f208d05/ios) 有说明。Veloq 的锁不管通知。
