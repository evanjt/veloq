---
title: Health Connect
description: 通过 Health Connect 导入 Android 手机上各个应用的训练和健康数据。
sidebar:
  order: 5
translatedFrom: 0824fc0c0f65880eb2a9f2b6297346ee99cad2bd
claims:
  - says: Health Connect brings activities and wellness from apps on the phone.
    proof: src/features/settings/components/AddSourceSheet.tsx#DETAIL_KEY
  - says: Health Connect shares the last 30 days with Veloq unless past data is allowed, and the source's page says so.
    proof: src/i18n/locales/en-GB.json#historyLimit
  - says: The history grant is changed in the phone's settings, and Veloq reads it again when you return to the app.
    proof: src/features/settings/components/SourcesList.tsx#healthConnectHistoryHeld
  - says: Veloq declares read permissions for Health Connect and no write.
    proof: src/features/health/index.ts
  - says: Deleting a workout in the health app removes it from Veloq unless you have added to it.
    proof: src/i18n/locales/en-GB.json#healthDeleteRemoves
  - says: Health Connect is ranked among the wellness sources after intervals.icu and Garmin, and before Apple Health.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/wellness_resolve.rs#PRECEDENCE
---

在 Android 上，Health Connect 是手机上各个应用存放训练和每日数据的地方。Veloq 把它当作一个数据源来读取，所以手表应用或骑行应用录制的活动，不需要账号也能进入资料库。

## 添加它

在你的账号页面的 **{{label sources.title}}** 列表里，用 **{{label feed.emptyLibrary.addSource}}** 添加 Health Connect。Veloq 会先问你，它的数据的加密副本能不能发到你的备份存储，然后 Android 会问你要共享哪几类数据。如果没有授予访问权限，数据源页面会这样说，并指引你去手机的设置。Veloq 只读取，不声明任何写入权限。

{{gallery sources-screen held}}

## 三十天，除非你允许更多

默认情况下，Health Connect 共享最近 30 天。只要这是上限，数据源的页面就会这样说明。在手机的设置里允许读取过去的数据，再回到 Veloq，它会重新读取这项授权，更早的历史就会进来。

## 每次读取都是一个任务

Health Connect 连接期间，Sync and downloads 下的任务列表里有一行，叫 Reading your health data。每次读取是它历史里的一次运行，写明它新增、修改或移除了多少个活动。如果训练已经进来之后，读取中健康数据的部分失败了，这次运行会以部分完成结束并写明原因，数据源页面也会显示同样的原因。

## 删除一次训练

如果你在健康应用里删除一次训练，它也会从 Veloq 里消失，除非你已经在它上面添加过内容。移除数据源就不一样了：所有训练都会保留。

## 与其他数据源并用

当 intervals.icu 和 Garmin 都没有时，某一天的健康数据可以来自 Health Connect，它排在 Apple Health 和文件之前。见[哪个数值胜出](../advanced/which-figure-wins/)，以及[移除数据源](../removing-a-source/)。
