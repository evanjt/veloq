---
title: 命令行与脚本
description: veloq 命令、它的终端仪表盘、智能体服务器、Python 包和连接 API，以及它们背后的细节。
sidebar:
  order: 7
translatedFrom: e3de702ccbe93e041894c0beb3abea0d9d902106
claims:
  - says: The veloq command, the Python package and the Connect page all ask the phone over the same encrypted link, and no method deletes an activity.
    proof: web/connect/methods.json
  - says: The veloq command and the Python package are built in the tree but not yet published to a package index.
    proof: web/connect/linkPublished.json
---

`veloq` 命令和 Python 包访问你手机上资料库的方式，和 Connect 页面一样：通过两台设备之间的一条加密通道，不需要账号，Veloq 服务器上也没有任何副本。这个主题讲的是它们背后的细节。

两者都还没有发布到软件包索引，所以这些页面不给出安装命令。两者都从 Veloq 源码构建。

## 细节

- [veloq 命令](advanced/the-veloq-command/)
- [终端仪表盘](advanced/the-terminal-dashboard/)
- [让智能体使用你的资料库](advanced/giving-an-agent-your-library/)
- [Python 和 shell 脚本](advanced/scripts-in-python-and-a-shell/)
- [连接 API](advanced/the-link-api/)
