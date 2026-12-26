---
title: 进入方式
description: 把活动导入 Veloq 的所有方式，以及每种方式能带来什么。
sidebar:
  order: 2
translatedFrom: fb7bf0d474c955f6b7dcf59472edf68f25cf8281
claims:
  - says: The first screen offers the demo, recording on the phone, intervals.icu, a Garmin key, starting without an account and, on a phone with one, the health store, and under "Other ways in" a restore, connecting both, importing from a computer, signing up and an API key.
    proof: src/features/auth/screens/LoginScreen.tsx
  - says: Setting up both signs in with intervals.icu first and then opens a sheet for the Garmin key, which can be skipped, and the key is added beside the intervals.icu sign-in.
    proof: src/features/auth/components/GarminSetupHost.tsx
  - says: Starting without an account opens a library filled from files, and wipes nothing already on the phone.
    proof: src/shared/app/AuthStore.ts#enterFilesMode
  - says: An API key is checked with intervals.icu before it is kept.
    proof: src/features/auth/hooks/useApiKeyLogin.ts
  - says: Signing in with intervals.icu asks for read access to activities, wellness, the calendar and settings, and asks for write access to activities when the first recording wants to upload.
    proof: src/features/auth/constants.ts
  - says: Signing in to an account over a library with the same identity adopts it, and signing out keeps the library on the phone.
    proof: src/features/auth/lib/accountChange.ts
  - says: Import takes FIT, GPX and TCX files, each also gzipped, and skips files already in the library.
    proof: modules/veloqrs/rust/veloq-import/src/walk.rs
  - says: Inside a folder or an archive, import opens zip, 7z and tar archives and gzip, bzip2, xz and Zstandard files, nested in each other, and knows each by its first bytes when its name is wrong.
    proof: modules/veloqrs/rust/veloq-import/src/walk.rs#READABLE
  - says: One pick takes files and archives together, and the picker, a file shared or opened into the app, and Connect all offer what the import reads from the same table.
    proof: src/shared/native/readable.ts
---

第一个界面以 **{{label login.tryDemo}}** 打头，那是一个什么都不保留的示例资料库，然后才是好几扇门。它们通到同一个地方，也就是你手机上的资料库，区别只在于由什么来持续补充它。以后还可以添加更多来源，所以第一次的选择并不是一辈子的事。

## 各种开始方式

**{{label login.startRecord}}** 会打开一个空的资料库，停在录制界面上。它不需要账号，每一次录制都保存在手机上。

**{{label login.loginWithIntervals}}** 内容最多。新活动会自动到达，连同你的健康数据、计划日历和 intervals.icu 自己的各项数据。Veloq 会请求读取你的活动、健康数据、日历和设置，只有在第一次录制要上传时，才会再请求写入权限。授权码的交换经过 `auth.veloq.fit`，这是一个小小的中转服务，它保管应用的密钥，不保管你的任何数据。这种方式需要联网。还没有账号？**{{label login.createAccount}}** 会打开 intervals.icu 的注册页面。

**{{label login.startWithoutAccount}}** 不用注册任何东西。它会打开一个空的资料库，并带你到文件导入，让你把手头已有的内容导进来。从这里开始，手机上的一切都能用：路段、路线、体能、备份和录制。你放弃的是新活动的自动到达，因为没有东西在给资料库供数据。

**{{label login.startGarmin}}** 会打开一个面板，带你到 Garmin 的密钥页面，然后接收你粘贴的密钥。它不需要 intervals.icu 账号：Garmin 发来你的活动和健康数据，Veloq 在应用打开时检查有没有新的。

每个按钮下面都列出了这种方式能带来什么，以及何时提醒你，方便你在了解取舍后再选。Veloq 没有自己的账号：以后可以随时添加或移除任何来源，你的资料库都会保留。

使用健康数据库开始的选项，只会显示在有健康数据库的手机上。它会打开资料库，然后请求访问该数据库的权限。

## Garmin 与 intervals.icu 一起用

**{{label login.startBoth}}** 先用 intervals.icu 登录，然后打开 Garmin 密钥面板。密钥会添加在 intervals.icu 登录的旁边，绝不会取代它，所以 intervals.icu 的推送提醒和日历都会保留。**{{label login.garminSheetSkip}}** 会把 Garmin 留到以后，想加的时候随时可以在“来源”下的 Garmin 连接器里添加。

| 数据 | intervals.icu | Garmin 密钥 | 两者都用 |
| --- | --- | --- | --- |
| 活动 | {{label login.compareKindActivities}} | {{label login.compareKindActivities}} | {{label login.compareKindActivities}} |
| 健康数据 | {{label login.compareKindWellness}} | {{label login.compareKindWellness}} | {{label login.compareKindWellness}} |
| 日历 | {{label login.compareKindCalendar}} | 无 | {{label login.compareKindCalendar}} |
| 提醒 | {{label login.compareNotifyPush}} | {{label login.compareNotifyOnOpen}} | {{label login.compareNotifyPush}} |

## 导入文件

不登录账号直接开始，会落在 **{{label importCollection.title}}**，你也可以从“设置”里的 **{{label settings.groupKeeps}}** 下进入。

{{walk settings-import}}

它支持 FIT、GPX 和 TCX 文件（也包括用 gzip 压缩的），以及它们的压缩包，可以一次选完，也可以直接选整个文件夹。在文件夹或压缩包里，它能打开 zip、7z 和 tar 压缩包，以及 gzip、bzip2、xz 和 Zstandard 文件，哪怕层层嵌套也行；文件名不对时，它会按文件的实际内容来判断。资料库里已有的文件会被跳过。Veloq 也能读取整个账号的导出文件。别人分享给 Veloq、或者从其他应用里用 Veloq 打开的文件，不管装在哪种压缩包里，走的都是同一条路。

## 从电脑导入

**{{label login.otherWays}}** 下的 **{{label login.importFromComputer}}** 同样不需要账号，但会打开 **{{label remoteLink.title}}**：这是一种把电脑浏览器和手机关联起来、再把活动发送过去的方式。相关页面在 [Connect](../../connect/) 下。

{{walk settings-linked-devices}}

## 其他登录方式

在 **{{label login.otherWays}}** 下，除了 **{{label login.startBoth}}**、从电脑导入和 **{{label login.createAccount}}**，还有恢复和密钥：

{{walk sign-in-other-ways}}

- **{{label backup.restoreFromBackup}}** 从 Veloq 备份中找回资料库。参见[备份与隐私](../../data/)。
- **{{label login.useApiKey}}** 用你从 intervals.icu 开发者设置里复制的密钥登录。Veloq 会先向 intervals.icu 核对，再保存它。当 OAuth 不能用时就走这条路，代价是没有推送通知。

没有健康数据库的手机，就没有健康数据库这种开始方式。之后可以在 Android 上添加 Health Connect，在 iPhone 上添加 Apple Health，入口在 **{{label settings.account}}** 添加。

## 已经有资料库了？

退出登录后，你的资料库仍留在手机上，之后用同一个账号再登录，就会从原来的地方接着用。
