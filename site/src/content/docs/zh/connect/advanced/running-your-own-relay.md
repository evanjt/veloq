---
title: 运行你自己的中继
description: 怎么通过你自己运行的中继把手机和电脑互相介绍，这会改变什么，以及哪些仍然留在 Veloq 的服务上。
sidebar:
  order: 4
translatedFrom: d2b37f0fb4bffa0309506bf390410a5026465601
claims:
  - says: A relay introduces the two devices and carries no library data.
    proof: src/i18n/locales/en-GB.json#relayHint
  - says: veloq relay listens on every network address of the computer, on a port set by its listen flag.
    proof: modules/veloqrs/rust/veloq-cli/src/args.rs#RELAY_LISTEN
  - says: A relay address is a ws or wss address with a host and a path ending in a slash.
    proof: modules/veloqrs/rust/veloq-link/src/endpoints.rs
  - says: An invitation carries the relay choice to the phone so both ends meet at the same place.
    proof: modules/veloqrs/rust/veloq-link/src/endpoints.rs
  - says: veloq relay serves wss when given a PEM certificate chain and key, and refuses one without the other.
    proof: modules/veloqrs/rust/veloq-cli/src/args.rs#RelayCli
  - says: The phone's Relay address and STUN server fields are under Advanced on the Linked devices screen, and a blank field returns to Veloq's.
    proof: src/i18n/locales/en-GB.json#relayHint
  - says: The phone checks a relay address it is given and says whether it answered.
    proof: src/i18n/locales/en-GB.json#relayAnswered
  - says: veloq connect serves the Connect page from the computer itself, on a port that stays the same between runs, and the browser keeps its pairing per address.
    proof: modules/veloqrs/rust/veloq-cli/src/serve.rs#DEFAULT_PORT
  - says: The command's relay has no wake route, and the phone registers wakes only with Veloq's own helper server.
    proof: modules/veloqrs/rust/veloq-link/src/relay.rs
  - says: Veloq's helper server answers wake requests only for the origins it lists.
    proof: oauth-proxy/src/link/wake.ts#WAKE_ORIGINS
  - says: Each release attaches a zip of the Connect page to host elsewhere.
    proof: .github/workflows/release.yml
---

Veloq 在 `{{fact hosts.relay}}` 的中继是一个辅助服务，负责把你的手机和电脑互相介绍。两端见面期间，它能看到建立连接的消息和两端的地址，然后就退到一边，你的资料库从不经过它。如果连这一点你也不想用它，可以自己运行一个。

## 中继做什么

它只在两台设备之间传递建立连接的消息，别的什么都不做。中继不传输资料库数据。如果两台设备被介绍之后找不到直连的路径，关联就会失败。

## 运行一个

在两台设备都能访问到的电脑上运行：

```
veloq relay
```

它会打印出要交给手机的地址，以斜杠结尾。`--listen` 选择监听的地址和端口，不写的话，中继会在这台电脑的所有网络地址上监听 8787 端口。

要不借助第二个程序就通过 TLS 访问中继，请给它一条证书链和对应的密钥，都是 PEM 文件：

```
veloq relay --cert chain.pem --key key.pem
```

这样它会在同一个端口上提供 `wss`，并给手机一个 `wss://` 地址，填写时要用证书所对应的域名。只给两者之一会被拒绝。中继不会续期或获取证书，所以替换文件后要重启它。

在手机上打开 **{{label remoteLink.title}}**，再打开 **{{label remoteLink.advancedTitle}}**，在 **{{label remoteLink.relayLabel}}** 里输入地址。手机会检查它，并说 **{{label remoteLink.relayAnswered}}** 或 **{{label remoteLink.relayNoAnswer}}** 留空就会回到 Veloq 的中继。**{{label remoteLink.stunLabel}}** 对 STUN 服务器的用法一样，格式是 `host:port`。

{{walk settings-linked-devices}}

邀请会带着手机选的中继，所以两端会在同一个地方见面。电脑用 `veloq pair --relay` 给自己指定一个中继时，也会用同样的方式告诉手机。

## 自己提供页面

Connect 页面是一组静态文件，你也可以自己提供。

`veloq connect` 从你的电脑提供这个页面，并在浏览器里打开它。页面就是这个命令构建时带上的那一份。端口保持在 {{fact connect.port}}，除非你另外指定，因为浏览器会按地址保存关联，端口变了，每次都会从未关联开始。从你自己的地址提供的页面是一条独立的关联，和你在 `veloq.fit/connect` 建立的那条无关。如果你不想每次访问都从某个主机加载网页，就选这份副本：只有你安装新版本的命令时，它才会变。

每个版本还会把这个页面作为 zip 附上，你可以托管在自己的服务器上。发布流程会为它附上的每个文件出具证明，所以 `gh attestation verify <file> --repo <owner>/<repo>` 可以用它来核对下载的文件。从 crate 注册表用 `cargo install` 构建的副本没有证明。

## 仍然留在 Veloq 辅助服务上的内容

有两件事不会转到你的中继上。

- **唤醒。** 你自己的中继只负责介绍设备，没有唤醒的通路。手机只会把唤醒注册到 Veloq 自己的辅助服务上，而它只对列出的来源回应唤醒请求。Veloq 的辅助服务会回应它自己页面的唤醒，以及默认端口上、位于 `127.0.0.1` 或 `localhost` 的 `veloq connect`。其他来源的页面，包括你选了别的端口的那份副本，都无法唤醒已关闭的 Veloq，只能在手机上应用打开时读取。唤醒怎么工作，见[关联发送的内容](../what-the-link-sends/)。
- **https 页面。** 通过安全地址加载的页面只能打开安全的套接字，所以这样的页面要用 `wss` 地址的中继，可以用带 `--cert` 和 `--key` 的 `veloq relay`，也可以在前面放一个 TLS 代理。

你运行的中继，隐私程度只取决于它所在的那台机器，而且它能读到建立连接的消息，里面写着两端的地址。它读不到资料库，因为通道是在两台设备之间加密的。
