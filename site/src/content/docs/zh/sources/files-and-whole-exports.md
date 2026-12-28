---
title: 文件和完整导出
description: 把活动文件、文件夹、压缩包和整个账号的导出导入 Veloq，以及哪些会被跳过。
sidebar:
  order: 1
translatedFrom: 5e586a16e1b3ce2e1c975c3f46b2c30e60c43704
claims:
  - says: Import takes FIT, GPX and TCX files, each also gzipped, and skips files already in the library.
    proof: modules/veloqrs/rust/veloq-import/src/walk.rs
  - says: One pick takes files and archives together, and the picker, a file shared into the app, and Connect all offer what the import reads from the same table.
    proof: src/shared/native/readable.ts
  - says: The import screen is reached from Settings, under the group that keeps your data, and says files already in the library are skipped.
    proof: src/features/settings/components/ImportCollection.tsx
  - says: The screen has a guide to getting a whole history, with a row per service, from an account export that holds activities and any wellness days in one file, which arrives as a zip to save on the phone and choose.
    proof: src/i18n/locales/en-GB.json#guideZip
  - says: Several zips can be chosen at once.
    proof: src/i18n/locales/en-GB.json#guideZip
  - says: A library of imported files has no account, no credential and no connector.
    proof: src/shared/app/source/index.ts#files
---

文件是唯一不需要账号的数据源。你把已有的东西带进来，Veloq 把它们读进手机上的资料库。

## 它能读什么

**{{label importCollection.chooseFiles}}** 一次选择就能导入 FIT、GPX 和 TCX 文件（也可以是 gzip 压缩的），以及它们的压缩包。**{{label importCollection.chooseFolder}}** 则导入整个文件夹。资料库里已有的文件会被跳过，所以再次选同一个文件夹，只会添加新的内容。

{{walk settings-import}}

这个界面在设置里，位于 **{{label settings.groupKeeps}}** 组下，打开后标题是 **{{label importCollection.title}}**。从别的应用分享给 Veloq 或用 Veloq 打开的文件，走的是同一条路。 从用数据线连接的 Garmin 手表复制出来的文件，走的也是同一条路：见[用数据线连接的 Garmin 手表](../garmin-watch-cable/)。

## 整个账号的导出

账号服务的导出文件里有你的活动，有时还有你每天的健康数据，都在一个文件里。去该服务的隐私或数据页面申请即可。它会以带 zip 的邮件寄来：把 zip 保存到手机上，然后在这里选择它。可以一次选择好几个 zip。同一界面上的 **{{label importCollection.guideTitle}}** 为每个服务各设一行，**{{label importCollection.guideActivitiesTitle}}** 和 **{{label importCollection.guideDeviceTitle}}**，告诉你去哪里申请。

在存储任何内容之前，界面会显示它找到了什么：有多少活动是新的，有多少与你已有的活动匹配、只补上缺少的部分，以及有哪些读不了。

## 它不做什么

文件带来活动，以及导出里有的健康数据。它们不带日历、体能数据和提醒，因为导入之后没有任何东西继续给资料库供数。两个数据源给出相同数值时各自如何排名，见[哪个数值胜出](../advanced/which-figure-wins/)，文件是如何读取的，见 [Veloq 读取和写入的文件](../../data/advanced/file-formats/)。
