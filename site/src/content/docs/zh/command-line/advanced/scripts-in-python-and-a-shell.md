---
title: Python 和 shell 脚本
description: 用 veloq Python 包、shell、JavaScript 或 Go 脚本访问手机，以及目前各自怎么运行。
sidebar:
  order: 4
translatedFrom: 1696d20473473e20bb782e410a2aef6e6958d91b
claims:
  - says: The Python package needs Python 3.11 or later.
    proof: python/veloq/pyproject.toml
  - says: veloq.connect pairs by QR code or by code, and takes the rights to ask for, an address, a relay, a STUN server and direct only.
    proof: python/veloq/src/veloq/connect.py
  - says: The Python package keeps its pairing in a file of its own, which VELOQ_LINK_STATE moves, apart from the command's.
    proof: python/veloq/src/veloq/connect.py#state_path
  - says: The package has five example scripts.
    proof: python/veloq/examples
  - says: The package is built into a wheel with maturin.
    proof: python/veloq/pyproject.toml
  - says: A shell, JavaScript and Go example each drive the command, and a Rust example drives the client crate.
    proof: modules/veloqrs/rust/veloqrs/examples/link
  - says: The Connect page's Script button stays hidden until the package is published.
    proof: web/connect/linkPublished.json
  - says: The crate is named veloq-cli and the binary it builds is veloq, and the crate is not published.
    proof: modules/veloqrs/rust/veloq-cli/Cargo.toml
  - says: A release build of the command stops unless the Connect page it embeds has been built.
    proof: modules/veloqrs/rust/veloq-cli/src/embed_check.rs
  - says: The Rust client has one example, a full flow that pairs, reads, exports and reconnects.
    proof: modules/veloqrs/rust/veloq-link-client/examples/link_flow.rs
---

脚本访问你的资料库的方式和 Connect 页面一样，都是向手机询问。这里没有可调用的网址，也没有可读取的文件，所以脚本要通过 `veloq` 命令、Python 包或 Rust 客户端来访问。

命令和包目前都还没有上架软件包索引。在那之前，两者都要从 Veloq 源码的克隆里构建。

## Python

这个包需要 Python 3.11 或更高版本。它是异步的：

```python
import asyncio
import veloq

async def main():
    async with await veloq.connect() as phone:
        page = await phone.feed.page(limit=5)
        print(page)

asyncio.run(main())
```

`veloq.connect(name, by=..., scope=..., address=..., relay=..., stun=..., direct_only=...)` 第一次调用时完成关联，之后直接返回手机。`by` 是 `"qr"` 或 `"code"`，`scope` 是要申请的权限，读取权限始终包含在内。第一次调用会进行关联：打印一个二维码，到 **{{label remoteLink.title}}** 里扫描，或者用 `by="code"` 得到一个十二位的码，在那里输入。方法可以作为属性调用，比如 `phone.feed.page(limit=5)`，也可以按名称调用，比如 `phone.call("feed.page", {"limit": 5})`。这个包还提供 `import_files`、`export_library` 和 `discover`，表格形式的回答可以用 `to_pandas()` 转成 pandas 表格。

这个包把关联保存在 `XDG_CONFIG_HOME` 里的 `veloq-link-python.json`，没有设置时保存在 `~/.config`，也可以保存在 `VELOQ_LINK_STATE` 指定的文件里。这个文件与命令的文件是分开的，所以 Python 和命令各自持有自己的关联。

如果手机已经移除了这台电脑，`connect` 会失败，手机有回应时会如实说明。如果手机没有回应，被移除的电脑和不在身边的手机看起来一样，所以错误信息还会提示 `connect(pair=True)`。这个调用会重新关联，再显示一次码或二维码，运动员接受后，新的关联会取代旧的。没有 `pair=True` 时，这个包绝不会自己去关联，所以只是不在身边的手机，会被直接重新连上。

### 从克隆里构建

```
pip install maturin
cd python/veloq
maturin build --release --out dist
pip install dist/veloq-*.whl
```

### 示例

`python/veloq/examples` 里有五个脚本：`connect_and_list.py` 完成关联并列出最新的活动，`training_summary.py` 打印本周、本月以及最近三个月和六个月的体能数据，`import_folder.py` 导入一个文件夹或 zip，`export_library.py` 把一段时间的数据导出为 zip，`flow.py` 完成关联、列表、读取一个活动、导出它并重新连接。只读取的脚本只申请读取权限。

## shell、JavaScript 或 Go

`veloqrs` 示例文件夹的 `link/` 下有 `flow.sh`、`flow.mjs` 和 `flow.go`，它们各自运行 `veloq` 命令并读取它的 JSON：关联、列出最近的活动、读取一个、导出它并重新连接。它们只申请读取权限。先从克隆里构建命令，用 `cargo install --debug --path` 指向 `veloq-cli` 这个 crate，它会构建出 `veloq` 这个程序。发布版构建要等它携带的 Connect 页面构建好才会进行，所以从克隆里请用调试版构建。

## Rust

客户端 crate `veloq-link-client` 同样没有发布。在克隆里的 Rust 工作区运行 `cargo run -p veloq-link-client --example link_flow`，会用 Rust 跑一遍同样的流程。

## 脚本按钮

Connect 页面有一个“脚本”按钮，会显示这些用法。在这个包发布之前它一直是隐藏的，所以你自己托管的页面暂时不会显示它。
