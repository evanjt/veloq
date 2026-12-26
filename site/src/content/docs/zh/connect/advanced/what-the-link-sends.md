---
title: 关联发送的内容
description: 手机和电脑之间传输什么，途中的每个辅助服务能看到什么，以及一台已关联的设备被允许做什么。
sidebar:
  order: 3
translatedFrom: 7e0fb78b2964c69974f6a7bcf57173cd8b5d26b0
claims:
  - says: Pairing proofs are an HMAC-SHA256 under the invitation's secret over the role and both certificate fingerprints, and each end then holds the other's fingerprint.
    proof: modules/veloqrs/rust/veloq-link/src/pairing.rs#proof
  - says: The relay's rooms hold two peers, take only offer, answer, ice and bye messages, and cap a message and the number a peer may send.
    proof: oauth-proxy/src/link/room.ts#SETUP_TYPES
  - says: A third peer joining a room pushes out the oldest.
    proof: oauth-proxy/src/link/room.ts#MAX_PEERS
  - says: A wake is a push the phone can answer for a few seconds, and the worker allows two quiet wakes a minute, six an hour and one visible wake a day for each link.
    proof: oauth-proxy/src/link/wake.ts#WAKE_LIMITS
  - says: A push waits at most a minute for the phone.
    proof: oauth-proxy/src/link/wake.ts#PUSH_TTL_SECS
  - says: The visible wake on an iPhone carries a fixed text and no device name or data.
    proof: oauth-proxy/src/link/wake.ts
  - says: The page's content security policy lets it talk to itself, the helper server and the map and elevation tile hosts.
    proof: web/connect/index.html
  - says: The country shown beside a connection is looked up on the phone from a table inside the app, so nothing is sent to an outside lookup, and it is approximate.
    proof: modules/veloqrs/rust/veloqrs/src/remote/country.rs
  - says: A connection holds sixteen asks outstanding and answers busy to more.
    proof: modules/veloqrs/rust/veloq-link/src/request.rs#MAX_OUTSTANDING
  - says: Reading is always given, and the right to edit, to import and to delete are each a switch on the phone, with deleting starting off.
    proof: src/features/settings/components/PairingAskSheet.tsx
  - says: No method deletes an activity.
    proof: web/connect/methods.json
  - says: The phone writes only when Veloq is in front of the athlete, and a write while the phone is locked answers that the phone is locked.
    proof: modules/veloqrs/rust/veloqrs/src/remote/service.rs
---

Connect 没有保存你资料库的服务器。页面、`veloq` 命令和 Python 包，各自通过两台设备之间的一条加密通道与你的手机通信。这一页列出还涉及哪些别的环节，以及它们各自能看到什么。

{{diagram linking-a-computer}}

## 建立关联

电脑会显示一份邀请，一个持续 {{fact link.pairingSeconds}} 秒的二维码。你的手机扫描它，并在分享任何内容之前问你这台设备可以做什么。

然后双方都要证明自己持有邀请的密钥。每份证明是用这个密钥对发送方的角色和双方证书指纹做的 HMAC-SHA256，所以为一方做的证明绝不会被当作另一方的。每一端随后保存对方的指纹，并拒绝与之不符的证书，所以中继上的陌生人无法取代任何一端。手动输入的码比二维码弱，二维码的密钥是 32 个随机字节，中继永远看不到：码只有 60 位，而且中继会被告知码所指的房间，所以在从码里取出房间和密钥之前，先用 Argon2id 对码做拉伸，让每次猜测都付出代价。算出了码的中继，仍然可以在那次关联里取代任何一端。

密钥在第一次使用时就作废，不管证明是对是错。之后关联会在最后一次连接后持续 {{fact link.idleDays}} 天，每次连接都会续期。

## 谁看到什么

| 辅助服务 | 它能看到 | 它绝不会看到 |
|---|---|---|
| 中继的房间，位于 `{{fact hosts.relay}}` | 邀请的 offer、answer、连接候选和一条再见的消息，以及房间开着时两端的地址 | 任何资料库数据。通道是在两台设备之间加密的 |
| 唤醒记录 | 唤醒密钥、手机的推送令牌、它的平台、一个过期时间，以及最近几次唤醒的时间 | 姓名、活动、你是谁 |
| 推送服务 | 发出过一次唤醒，在 iPhone 上还有固定的文字“A linked browser is asking to connect” | 设备名称或任何数据 |
| STUN 服务器，`{{fact hosts.stun}}` | 一次地址查询 | 其他任何内容 |
| `veloq.fit` | 有人取走了一个静态页面。它还会在每次访问时提供页面的代码 | 通过关联发送的任何内容，除非这个主机被接管：因为读取资料库的代码是它写的 |

`veloq.fit/connect` 上的页面是从一个发布版本构建的，并且每天检查。每次部署都会写出一份带签名的清单，列出每个文件的 SHA-256，一个每日任务会把线上页面读回来，有任何差异就报失败。这能发现页面被改动，但不能阻止，也发现不了只提供给某一个浏览器的页面。如果想完全不信任这个主机，请运行 `veloq connect`，它会从你自己的电脑提供页面。

房间里有两个对端，第三个加入时会把最早的挤出去。它只接受四种消息，限制一条消息的大小和每个对端能发送的数量，十分钟后关闭，所以它不能当作传输其他东西的管道。

页面的内容安全策略只允许它访问自己、辅助服务器，以及地图和海拔瓦片主机，别的一律不行。

同一个网络上的手机和电脑可以完全不经过中继就连上，这时连接显示为 **{{label connectPage.connection.pathDirect}}**。跨互联网时显示为 **{{label connectPage.connection.pathInternet}}**。由中继介绍的连接会说它是由 **{{label connectPage.connection.setUpRelay}}** 建立的，不管它之后走的是哪条路径。中继只传递建立连接的消息：**{{label remoteLink.howRelay}}** 没有数据中继，所以如果两台设备无法形成直连路径，关联就用不了。

## 唤醒手机

已关联的浏览器保存着它自己的副本，即使 Veloq 没有打开，也可以请手机发送有变化的内容。这是通过推送实现的，在关联持续期间，服务端的 worker 保存着唤醒密钥和手机的推送令牌。它限制每个关联每分钟两次静默唤醒、每小时六次，以及每天一次可见唤醒，也就是一条你点一下的通知。一次推送最多等手机一分钟。

手机会回应几秒钟，而且只读取。写入需要 Veloq 在你面前，因为经过关联做出的更改应该是你能看到的。手机锁屏时的写入会被拒绝，页面会提示在手机上打开 Veloq。电脑连接期间，手机屏幕会保持常亮。

## 已关联的设备可以做什么

每个关联有四种权限，在建立时于手机上设定，之后可以在 **{{label remoteLink.title}}** 里修改。读取始终授予。编辑、导入和删除是开关，删除默认关闭。

| 权限 | 允许它 |
|---|---|
| 读取 | 读取资料库并导出，以及结束它自己的关联 |
| 编辑 | 重命名、排除，以及修改设置和路段 |
| 导入 | 导入活动文件 |
| 删除 | 删除路段、标签和力量训练 |

无论权限如何，没有任何方法可以删除活动。方法的集合就是[关联的 API 参考](/api/)列出的那 {{fact link.methodCount}} 个，协议版本 {{fact link.protocol}}。

一个连接同时最多有十六个请求，超出的会回答 **busy**，每个列表都是一页一页读取的。

手机上每个连接旁边的国家，是从应用内部的一张表里查出来的，所以不会询问任何外部服务，而且它是近似的：它记录的是一段地址最初分配给哪里。
