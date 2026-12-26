---
title: 没有 intervals.icu 能做什么
description: 每种登录方式能做什么，以及哪些需要 intervals.icu 账号。
sidebar:
  order: 3
translatedFrom: 062380e143bee7311faf881a1c2b60d69dbbc629
claims:
  - says: Each way of signing in is one of intervals.icu with OAuth, intervals.icu with an API key, a Garmin key, imported files alone, or the demo.
    proof: src/shared/app/source/index.ts#SOURCES
  - says: Only the intervals.icu sign-ins have pages of their own to send you to.
    proof: src/shared/app/source/index.ts#links
  - says: A push token is registered only with an OAuth sign-in, since the server proves the athlete with an OAuth token alone.
    proof: src/shared/app/source/index.ts#remotePush
  - says: The phone announces an activity that arrives without your action where a source delivers activities in the background, which is an intervals.icu push or a Garmin pull.
    proof: src/shared/app/source/index.ts#localNotify
  - says: An OAuth grant carries scopes, so writing needs a write scope it may lack.
    proof: src/shared/app/source/index.ts#scoped
  - says: A new recording stays on the device when no credential that can upload is held, when the grant has no write permission, or when you turned automatic upload off.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/recording_destination.rs#FfiKeptReason
  - says: Soreness, fatigue, stress, mood and motivation come from intervals.icu alone, and fitness, fatigue, form and eFTP come from intervals.icu alone, blank without it.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/wellness_resolve.rs#PRECEDENCE
  - says: A library of imported files has no account, no credential and no connector.
    proof: src/shared/app/source/index.ts#files
---

用 Veloq 不需要 intervals.icu 账号。资料库在手机上，Garmin 密钥、活动文件、你录制的活动和手机自带的健康存储，每一个都能填满它。没有账号时变的，是账号原本替你做的事。

## 每种进入方式能做什么

| | 打开它自己的页面 | 推送通知 | 活动到达时通知 | 写入需要授权范围 |
|---|---|---|---|---|
| {{label settings.authOAuth}} | {{fact sources.oauth.sitePages}} | {{fact sources.oauth.remotePush}} | {{fact sources.oauth.localNotify}} | {{fact sources.oauth.scoped}} |
| {{label settings.authApiKey}} | {{fact sources.apiKey.sitePages}} | {{fact sources.apiKey.remotePush}} | {{fact sources.apiKey.localNotify}} | {{fact sources.apiKey.scoped}} |
| {{label settings.authGarmin}} | {{fact sources.garmin.sitePages}} | {{fact sources.garmin.remotePush}} | {{fact sources.garmin.localNotify}} | {{fact sources.garmin.scoped}} |
| {{label filesSource.authLabel}} | {{fact sources.files.sitePages}} | {{fact sources.files.remotePush}} | {{fact sources.files.localNotify}} | {{fact sources.files.scoped}} |
| {{label settings.authDemo}} | {{fact sources.demo.sitePages}} | {{fact sources.demo.remotePush}} | {{fact sources.demo.localNotify}} | {{fact sources.demo.scoped}} |

这张表是在构建本站时从代码里读出来的。

你有的每个数据源都是账号页上的一行。只有一个 Garmin 密钥时是这个样子，其他进入方式留着待添加：

{{gallery sources-list added-source}}

## Garmin 和 intervals.icu 一起用

两者可以同时连接，从第一个界面用 **{{label login.startBoth}}** 开始，或者之后从 Garmin 连接器添加。Garmin 密钥是加在 intervals.icu 登录旁边的，从不替换它。每一类数值按什么顺序从哪个数据源取，见[哪个数值胜出](../which-figure-wins/)。

两者都连着时，intervals.icu 的推送负责提醒，Garmin 的拉取补上还没到的活动。第一个界面会列出每种开始方式带来什么。

## 这意味着什么

- **页面。**只有两种 intervals.icu 登录有自己的网站可以带你过去。Garmin 密钥、文件和演示都没有。
- **推送。**推送通知需要 OAuth 登录，因为服务器只靠 OAuth 令牌来证明你是谁。API 密钥注册不了。
- **活动通知。**数据源在后台送来活动的地方，是手机自己通知新活动。那是 intervals.icu 的推送（OAuth 登录有，API 密钥没有），或者 Garmin 的拉取。它不需要令牌。
- **写入。**OAuth 登录带着授权范围，所以把活动发上去需要一个你可能没授予的写入范围。

## 没有账号时的录制

不管你用什么登录，你录制的活动都存在手机上。只有在有能上传的凭据、授权允许写入、而且自动上传开着的时候，它才会去 intervals.icu。否则它留在设备上。上传怎么重试，见[同步是怎么工作的](../how-sync-works/)。

## 数值

没有 intervals.icu 时，负荷、体能、疲劳、状态、增长率和 eFTP 是空的。见[哪个数值胜出](../which-figure-wins/)。五项自我感受的数值（酸痛、疲劳、压力、心情和动力）没有别的来源，所以哪一天都不会显示它们。[这是谁的数字](../../../fitness/whose-number-it-is/)列出了没有 intervals.icu 的资料库仍然会显示什么。

## 什么保持不变

路线和路段、地图和图表都是在手机上根据资料库里的活动算出来的，所以不取决于活动来自哪里。
