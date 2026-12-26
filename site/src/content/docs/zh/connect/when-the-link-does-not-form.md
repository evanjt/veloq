---
title: 关联建立不起来时
description: 页面上每条提示是什么意思，以及该怎么办。
sidebar:
  order: 5
translatedFrom: f82f5a47e2284351352743020d27e82c38931bba
claims:
  - says: Writes need Veloq in front on the phone, and a write while it is locked answers that the phone is locked.
    proof: modules/veloqrs/rust/veloqrs/src/remote/service.rs#PHONE_LOCKED
  - says: A wake lets the phone answer reads for a short window while Veloq is not open.
    proof: src/features/settings/lib/deviceLink/remoteLink.ts#WAKE_WINDOW_MS
  - says: There is no relay of data, so if the two devices cannot form a direct path the link does not work.
    proof: modules/veloqrs/rust/veloq-link/src/lib.rs
  - says: A link code lasts two minutes and can be used once.
    proof: modules/veloqrs/rust/veloq-link/src/pairing.rs#PAIRING_TTL_SECS
  - says: A link lapses after thirty days without a connection.
    proof: modules/veloqrs/rust/veloq-link/src/pairing.rs#LINK_TTL_SECS
  - says: A page and a phone that do not speak the same version of the link say which one to update.
    proof: web/connect/link.ts
  - says: Clearing the browser's data makes the page forget its link.
    proof: web/connect/session.ts
---

Connect 出问题，多半是这三件事之一：手机没打开，码过期了，或者两台设备找不到对方。下面这些提示就是页面和手机上的原话。

{{walk connect-read-errors}}

## 页面和手机

| 你看到的 | 意思 | 怎么办 |
|---|---|---|
| **请在手机上打开 Veloq 并保持解锁** | 手机没有回应。 | 打开 Veloq 并保持在前台。页面会自动连上。 |
| **请在手机上打开 Veloq 以更改** | 读取可以来自副本或一次短暂唤醒，但修改需要应用在前台。 | 在手机上打开 Veloq，再操作一次。 |
| **需要手机** | 这台电脑的副本里没有那个页面。 | 在手机上打开 Veloq。 |
| 手机上显示 **关联码无效或已过期** | 这个码已超过 {{fact link.pairingSeconds}} 秒，或者已被用过。 | 从页面上取一个新码，再扫一次。 |
| **请更新手机上的 Veloq** | 手机的版本比页面所支持的旧。 | 更新 Veloq，然后刷新页面。 |
| **请刷新页面** | 手机的版本比页面新。 | 刷新页面。如果还是这样，说明更新的页面还没上线。 |
| **此浏览器无法与手机关联** | 浏览器无法建立连接或保存密钥。 | 使用最新版的 Chrome、Edge 或 Firefox。 |
| **此浏览器忘记了它的关联** | 它保存的数据被清除了。 | 重新扫码。 |

{{walk connect-phone-behind}}

## 已关联，但页面还在等

大多数操作都需要手机处于打开状态。从副本读取则不需要，而且推送可以把手机唤醒几秒钟，取回变化的内容。写入、导入和导出始终需要 Veloq 打开并在前台。

在 iPhone 上，如果唤醒没有送达，会改为显示一条通知让你点开。

你在手机上断开连接之后，或者手机有一阵子联系不上时，页面会提供 **通知手机**。它会请辅助服务在手机上显示一条通知，你点一下就能打开 Veloq。页面会告诉你请求是什么时候发出的。辅助服务对每个关联每天只允许发一条这样的通知，所以同一天再按一次会被拒绝，页面也会这么说。

## 两台设备找不到对方

Veloq 不用任何服务器来传送你的数据。两台设备通过一个辅助服务互相介绍，然后直接通信。如果建立不了直连，关联就不能用，也没有备用中继。

- 先把两台设备接到同一个 Wi-Fi。页面在联系不上手机时给出的建议也是这个。
- 在 **{{label remoteLink.title}}** 的 **{{label remoteLink.advancedTitle}}** 里，确认 **{{label remoteLink.directTitle}}** 已打开。默认是开的。手机会在那里列出它应答的所有地址，每个地址都有自己的 **{{label remoteLink.directAddressCopy}}**。
- 使用 VPN 时，手机有不止一个地址，而电脑只能连上其中一部分。当页面说手机没有应答时，它会提供一个填地址的框：输入手机显示的某个地址，页面会立刻去连。`veloq` 命令用 `--phone ADDR:PORT` 接受同样的地址。
- 隔离设备之间通信的工作网络或访客网络，会挡住直连。
- 在家里的电脑和使用移动数据的手机之间建立连接，还没有测试过，所以 Veloq 不作保证。

## 已经失效的关联

关联在 {{fact link.idleDays}} 天没有连接后失效。之后页面需要重新扫码。你也可以在手机的 **{{label remoteLink.title}}** 里移除某个浏览器，页面就会要求重新关联。

步骤见[关联电脑](../linking-a-computer/)。
