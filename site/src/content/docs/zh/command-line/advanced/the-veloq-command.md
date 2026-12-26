---
title: veloq 命令
description: veloq 的每个子命令，它们共用的参数，面向脚本的输出方式，退出码，以及它把关联保存在哪里。
sidebar:
  order: 1
translatedFrom: f3053c897d4650db8c7d99219f2525fde770cd3c
claims:
  - says: Pairing again replaces the pairing, so a state file holds one phone.
    proof: modules/veloqrs/rust/veloq-link-client/src/saved.rs
  - says: The pairing is kept in the file named by --state, else VELOQ_STATE, else veloq/pairing.json in the platform's config folder.
    proof: modules/veloqrs/rust/veloq-cli/src/link.rs#state_path
  - says: The command exits with 0 when done or when there is nothing to send, 1 on an error, and 2 when an import was declined or stored nothing.
    proof: modules/veloqrs/rust/veloq-cli/src/main.rs
  - says: With --json an error is printed on standard output as an object with the event error and a message.
    proof: modules/veloqrs/rust/veloq-cli/src/main.rs#finish
  - says: With --json each line is one event, and the events are scanned, sending, building, reading, importing, waiting, resumed, preview, declined, imported, watched and exported.
    proof: modules/veloqrs/rust/veloq-cli/src/report.rs
  - says: A waiting event says why, as background, dropped, silent or locked.
    proof: modules/veloqrs/rust/veloq-cli/src/report.rs
  - says: The command reads FIT, GPX and TCX files, loose or inside ZIP, GZ, TAR and TGZ archives, and a folder of them.
    proof: modules/veloqrs/rust/veloq-cli/src/scan.rs
  - says: veloq get refuses a method that writes, and veloq call runs any method.
    proof: modules/veloqrs/rust/veloq-cli/src/args.rs
  - says: veloq pair asks for the import right unless told otherwise, and always adds the read right.
    proof: modules/veloqrs/rust/veloq-cli/src/args.rs
  - says: The export forms are fit, gpx, table and decrypted, and the command has no sealed form.
    proof: modules/veloqrs/rust/veloq-cli/src/args.rs
  - says: Export takes a period with --since and --until and sport families with --sports.
    proof: modules/veloqrs/rust/veloq-cli/src/args.rs
  - says: With --watch, a file is taken once its size and time have stayed the same for --settle seconds, and the folders are listed again every --rescan seconds.
    proof: modules/veloqrs/rust/veloq-cli/src/watch.rs
  - says: The command names itself to the phone as veloq-link-example.
    proof: modules/veloqrs/rust/veloq-link-client/src/lib.rs
---

`veloq` 是给与你手机关联的电脑用的命令。它在终端里做 Connect 页面能做的事，所以可以放进脚本。资料库留在手机上，每条命令只请求它需要的内容。

{{diagram import-from-a-folder}}

## 关联

`veloq pair` 会在终端里显示一个二维码。在手机上打开 **{{label remoteLink.title}}**，在 {{fact link.pairingSeconds}} 秒内扫描它。在分享任何内容之前，手机会先问这台电脑可以做什么。

{{walk settings-linked-devices}}

`--scope` 列出除读取之外要申请的权限，可选 `read`、`import`、`edit` 和 `delete`。不写时命令会申请 `import`，读取权限始终会加上。

关联保存在一个文件里，一个文件对应一部手机。重新关联会替换它。`--state` 可以指定另一个文件，所以两部手机需要两个状态文件。`veloq agent --pair` 把智能体的关联保存在它自己的文件里，放在这个文件旁边。关联在 {{fact link.idleDays}} 天没有连接后会失效，每次连接都会续期。

## 子命令

| 命令 | 作用 |
|---|---|
| `veloq pair` | 把这台电脑与手机关联。 |
| `veloq phones` | 列出本网络上正在广播关联的手机，以及已关联的那部。`--listen` 设置监听多少秒。 |
| `veloq import PATH...` | 扫描这些路径，发送手机缺少的内容，显示手机的预览并询问。 |
| `veloq export --form FORM DIR` | 把资料库写入一个文件夹。 |
| `veloq get METHOD [JSON]` | 向手机提出一次读取。会写入的方法会被拒绝。 |
| `veloq call METHOD [JSON]` | 调用任何方法，读取和写入都行。 |
| `veloq methods` | 列出每个方法、它需要的权限和它的作用。 |
| `veloq dash` | [终端仪表盘](../the-terminal-dashboard/)。 |
| `veloq agent` | 一个[给智能体用的服务器](../giving-an-agent-your-library/)，只读取。`--pair` 会先关联智能体。 |
| `veloq connect` | 从这台电脑提供 Connect 页面。 |
| `veloq relay` | 运行[你自己的中继](../../../connect/advanced/running-your-own-relay/)。 |

`veloq --help` 和 `veloq SUBCOMMAND --help` 会列出每个参数。

### 每条命令共用的参数

`--json` 每行打印一个 JSON 对象，`--phone ADDR:PORT`（或 `VELOQ_LINK_PHONE`）给出手机的直连地址，在走中继之前先试它，`--relay` 和 `--stun` 指定你自己的中继或 STUN 服务器，`--direct-only` 绝不使用中继，`--state` 指定关联文件，`--wait-limit` 设置等手机回来最多等多少秒。不写 `--wait-limit` 的话，命令会一直等下去。

## 导入

`veloq import` 接受文件夹、文件，以及装着 FIT、GPX 和 TCX 文件的压缩包。它会问手机已经有哪些文件，只发送其余的。手机扫描它们并显示预览，由你确认，或者用 `--yes` 替你确认。手机必须保持打开并解锁，活动才能导入。

`veloq import --watch --yes DIR` 会一直运行，并导入每个出现或变化的文件，不显示预览，所以必须加 `--yes`。一个文件的大小和时间连续 `--settle` 秒（默认 2 秒）没有变化，才会被采用，文件夹每隔 `--rescan` 秒（默认 10 秒）会重新列一遍，用于不发送变化通知的磁盘。每个文件最终的状态是 sent、held、duplicate、unreadable、rejected 或 waiting。

## 导出

`veloq export` 写出 `fit`、`gpx`、`table` 或 `decrypted`，对应 Connect 页面的 FIT 文件、GPX 文件、活动表格和开放归档。它没有加密形式，而页面和 Python 有。`--since` 和 `--until` 接受 `YYYY-MM-DD` 形式的一天，按活动录制时的本地时钟来读，不会因这台电脑的时区而偏移，也可以是同一时钟上的秒数，`--sports` 接受运动大类，可选 Ride、Winter、Run、Water、Foot、Strength 和 Other。

## 输出和退出码

进度输出到标准错误，结果输出到标准输出。加上 `--json` 后，每行是一个事件：`scanned`、`sending`、`building`、`reading`、`importing`、`waiting`、`resumed`、`preview`、`declined`、`imported`、`watched` 或 `exported`。`waiting` 事件会说明原因：`background`、`dropped`、`silent` 或 `locked`。`locked` 表示手机没有在你面前时进行写入，打开 Veloq 就能继续。

| 退出码 | 含义 |
|---|---|
| 0 | 完成，或没有东西可发送 |
| 1 | 出错，以文本形式写到标准错误，加 `--json` 时则是标准输出上的一个 `error` 事件 |
| 2 | 导入被拒绝，或者什么也没有存下 |

在手机上，命令的关联显示为 `veloq-link-example`。
