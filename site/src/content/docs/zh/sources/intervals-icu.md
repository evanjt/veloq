---
title: intervals.icu
description: 用 intervals.icu 登录会带来什么，它如何保持最新，以及 OAuth 和 API 密钥的区别。
sidebar:
  order: 2
translatedFrom: 1b15a343fe66e6317625e76a25c6151508f42bdf
claims:
  - says: The intervals.icu source brings activities, wellness, fitness and form, the training calendar, and profile and zones.
    proof: src/features/settings/components/SourcesList.tsx#BRINGS_NOUNS
  - says: Signing in with intervals.icu asks for read access to activities, wellness, the calendar and settings, and asks for write access to activities when the first recording wants to upload.
    proof: src/features/auth/constants.ts
  - says: An API key is checked with intervals.icu before it is kept.
    proof: src/features/auth/hooks/useApiKeyLogin.ts
  - says: Push notifications are available with an OAuth sign-in and not with an API key.
    proof: src/shared/app/source/index.ts#remotePush
  - says: A signed-in intervals.icu source shows a button to use an API key instead, or OAuth instead, from its own page.
    proof: src/features/settings/components/SourcesList.tsx#useIntervalsKeySwitch
  - says: Fitness, fatigue, form and eFTP come from intervals.icu alone and stay blank without it.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/wellness_resolve.rs#PRECEDENCE
  - says: Removing an OAuth intervals.icu source also ends Veloq's access at intervals.icu, for every phone using the account.
    proof: src/features/settings/components/SourcesList.tsx#endRemoteAccess
---

intervals.icu 是内容最多的数据源。Veloq 没有自己的账号，也没有保存你训练数据的服务器：登录只是把你手机上的资料库连接到你的 intervals.icu 账号，活动会被复制到手机上。

## 它带来什么

活动、健康数据、体能和状态、训练日历，以及你的个人资料和区间。体能、疲劳、状态和 eFTP 是 intervals.icu 计算出来的数值，所以没有它就会留空。新活动在 intervals.icu 推送时到达，这需要 OAuth 登录。

## 两种登录方式

- **OAuth** 是常用的方式。你在 intervals.icu 自己的页面上登录，Veloq 请求读取你的活动、健康数据、日历和设置，只有在第一次录制要上传时，才会请求写入权限。这个交换会经过一个小小的中继，它保管着应用的密钥，不保存你的任何数据。它能让 intervals.icu 把提醒推送到手机上。
- **API 密钥** 是你从 intervals.icu 设置里复制的一串密钥。Veloq 会先向 intervals.icu 验证，然后才保留它。它收不到推送提醒。

从你的 **{{label sources.title}}** 列表里打开这个数据源，就可以在两者之间切换。你用的是哪一种，会显示在数据源的页面上。

{{gallery source-detail intervals}}

## 你在那边删除活动时

你在 intervals.icu 上删除的活动，会在下次同步时从手机上消失，除非另一个数据源也有它。Veloq 会为它保留一条历史记录，包含名称、运动类型、开始时间、距离和它被移除的原因。活动没了之后，这条记录仍然保留。

## 移除它

移除 intervals.icu 会保留它带来的所有活动和数值。OAuth 登录也会在 intervals.icu 那边被终止，这会让使用同一账号的其他手机退出登录。见[移除数据源](../removing-a-source/)。

想知道一个数据源能给你其他数据源给不了的什么，见[没有 intervals.icu 时哪些功能能用](../advanced/without-intervals-icu/)。
