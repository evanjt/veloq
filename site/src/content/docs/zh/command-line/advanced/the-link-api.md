---
title: 连接 API
description: 手机的方法如何命名和授权，协议版本，一个连接上的限制，调用可能返回的错误，以及关联不提供什么。
sidebar:
  order: 5
translatedFrom: 29dd3e1fa09587a6532617d669453de0e9e3a1fb
claims:
  - says: Every method has a name, a right it needs, whether it writes, and a description, and the table is generated from the engine's.
    proof: web/connect/methods.json
  - says: The generated schema files are produced from the engine's table of methods.
    proof: scripts/generate-link-schema.mjs
  - says: The phone and a client each name a range of protocol versions in link.hello and speak the highest both hold.
    proof: modules/veloqrs/rust/veloq-link/src/request.rs
  - says: Replies are binary frames from protocol version 3.
    proof: modules/veloqrs/rust/veloq-link/src/request.rs#FRAMED_FROM
  - says: A frame carries up to 16 KiB behind a 10-byte header, and a reply over a size is gzipped first.
    proof: modules/veloqrs/rust/veloq-link/src/frames.rs
  - says: A connection holds sixteen asks outstanding and answers busy to the next.
    proof: modules/veloqrs/rust/veloq-link/src/request.rs#MAX_OUTSTANDING
  - says: An export is read at most 1 MiB at a time.
    proof: modules/veloqrs/rust/veloq-link/src/request.rs#EXPORT_READ_BYTES
  - says: A list answers at most 100 rows a page.
    proof: modules/veloqrs/rust/veloqrs/src/remote/protocol/params.rs#MAX_PAGE
  - says: A request on a device that holds no link is refused as not linked.
    proof: modules/veloqrs/rust/veloqrs/src/remote/scope.rs
  - says: A call for a right the device was not given is refused as not permitted, naming the missing right.
    proof: modules/veloqrs/rust/veloqrs/src/remote/tests/scope.rs
  - says: A write while the phone is locked answers phone locked.
    proof: modules/veloqrs/rust/veloqrs/src/remote/service.rs#PHONE_LOCKED
  - says: A device always holds the read right, and the athlete adds edit, import and delete.
    proof: modules/veloqrs/rust/veloqrs/src/remote/scope.rs
  - says: A pairing with no common protocol version is answered version.
    proof: modules/veloqrs/rust/veloq-link/src/request.rs#VERSION
  - says: A method the phone does not have is answered unknown method.
    proof: modules/veloqrs/rust/veloqrs/src/remote/pairing.rs
  - says: A request with an id a frame cannot carry is refused as bad id.
    proof: modules/veloqrs/rust/veloq-link/src/request.rs#BAD_ID
---

Connect 页面、`veloq` 命令和 Python 包做的所有事，都是对手机上某个有名字的方法的一次调用。这一页讲的是脚本作者需要了解的这些调用。它不是网页接口：手机没有提供可以发送请求的地址。

## 没有网址

这里没有 HTTP 或 REST 接口，你的电脑上也没有保存你数据的服务器。脚本通过 [`veloq` 命令](../the-veloq-command/)、[Python 包](../scripts-in-python-and-a-shell/)或 Rust 客户端访问手机，它们各自持有[关联发送的内容](../../../connect/advanced/what-the-link-sends/)里讲的加密关联。

## 方法

一个方法有名字，比如 `feed.page`，还有它需要的权限、是否写入，以及一段说明。`veloq methods` 会列出手机上的每个方法及其权限，`veloq get METHOD '{"limit":5}'` 和 `veloq call` 用 JSON 参数运行一个方法。

这张表归引擎所有。方法列表、TypeScript 类型和 JSON schema 都由它生成，所以引擎里新增的方法会同时出现在这三处。

每次调用需要四种权限之一，由运动员在关联时授予：

| 权限 | 允许设备 |
|---|---|
| read | 进行所有读取并导出资料库。设备始终拥有它 |
| edit | 重命名、排除、修改设置和编辑路段 |
| import | 导入活动文件 |
| delete | 删除路段、力量训练，或把一个标签从所有活动上移除 |

没有任何方法可以删除活动。

## 协议版本

手机和客户端会在最先发送的 `link.hello` 里，各自说明自己支持的最新和最旧版本，然后使用双方都有的最高版本通信。当前版本是 {{fact link.protocol}}，手机仍会应答的最旧版本是 {{fact link.oldestProtocol}}。客户端比手机支持的最旧版本还旧，或者手机比客户端的还旧，都会被提示更新。

从版本 3 起，回复是一组二进制帧：每帧在 10 字节的帧头之后最多带 16 KiB，较长的回复会先用 gzip 压缩，再切开。

## 限制

- 一个连接最多同时有 {{fact link.asksOutstanding}} 个未完成的请求。下一个请求会得到 `busy` 的回答，而且不会运行。
- 一个列表每页最多返回 {{fact link.pageRows}} 行。要继续读，请求下一页。
- 导出一次最多读取 1 MiB。

## 错误

| 回答 | 含义 |
|---|---|
| `not linked` | 手机没有这台设备的关联，或者关联已经结束 |
| `not permitted: this device has no X scope` | 调用需要这台设备没有被授予的权限 |
| `phone locked` | 写入时，Veloq 没有在手机前台 |
| `unknown method: NAME` | 手机没有这个名字的方法 |
| `busy` | 已经有 {{fact link.asksOutstanding}} 个未完成的请求 |
| `bad id` | 请求的 id 是帧无法携带的 |
| `version` | 两端没有共同的协议版本 |
