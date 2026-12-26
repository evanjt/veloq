---
title: Veloq 是什么
description: Veloq 如何处理你的活动，保存什么，又保存在哪里。
sidebar:
  order: 1
translatedFrom: e2fd32820cba1e6ac70bc6ffe2fe224abffdfe19
claims:
  - says: The library is one database file in the app's own storage, and no Veloq server holds training data.
    proof: src/shared/native/engine.ts
  - says: The only Veloq server pieces are a sign-in relay at auth.veloq.fit and push device tokens.
    proof: src/features/auth/constants.ts#OAUTH
  - says: Sections and routes are found on the phone from tracks already in the library.
    proof: modules/veloqrs/rust/tracematch/src/sections/mod.rs
  - says: The app runs on Android and iOS at or above the stated versions.
    proof: app.json
---

Veloq 会读取你的活动，并比活动原来所在的地方展示得更详细。它把活动画在地图上，统计每个区间的用时，还会留意你一再回头走的道路和爬坡。负荷、体能、疲劳和状态来自 intervals.icu，所以没有 intervals.icu 账号就不会显示这些数据。

它围绕一个想法而建：数字属于你，并且保存在你的手机里。

## 它保存什么

一切都放进**资料库**，也就是应用自身存储空间里的一个数据库文件。活动、健康数据、路段、设置，以及据此算出的各项结果都在里面。没有 Veloq 账号，也没有任何 Veloq 服务器保存你的训练数据。只托管了两小块：一块是完成 intervals.icu 登录的中转服务（它保管应用的密钥，不保管你的数据），另一块是让通知找到你手机的推送令牌。

路段和路线同样在手机上计算，依据的是你资料库里已有的轨迹。详见[路线与路段](../../routes-and-sections/)。

## 活动从哪里来

资料库可以由多个来源填充，没有哪一个是必需的：

- **intervals.icu**，内容最丰富的来源。Veloq 与它没有隶属关系。它会带来计划日历、你的个人资料和它自己的各项数据。
- **Garmin 密钥**，不需要 intervals.icu 账号就能获取 Garmin 的活动。
- 你导入的**文件**：FIT、GPX、TCX 以及整个账号的导出文件。
- **Health Connect** 或 **Apple Health**，手机支持时可用。
- 在 Veloq 里直接**录制**一次活动。

下一页[进入方式](../ways-in/)会带你逐一了解这些选择。

## 运行要求

Veloq 可在 Android {{fact os.androidMin}} 及更高版本和 iOS {{fact os.iosMin}} 及更高版本上运行。

## 接下来读什么

想先看看再决定，就试试[演示模式](../the-demo/)。已经知道自己要什么，就去[进入方式](../ways-in/)。
