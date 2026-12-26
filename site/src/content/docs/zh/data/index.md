---
title: 你的数据
description: 你的资料库放在哪里，备份里有什么，以及 Veloq 读写的文件。
sidebar:
  order: 5
translatedFrom: dd9d5b4d7558ab1b7b8ce6ff3e61ffec9e4b32f0
claims:
  - says: The library is one SQLite file, routes.db, in the app's own storage, and no Veloq server holds training data.
    proof: src/shared/native/engine.ts
---

你的资料库就是你手机上的一个文件。备份、导出和导入搬动的都是它的副本，每一份副本你都能打开。这个主题讲的是它背后的细节：备份是怎么加密的，应用向手机要什么权限，以及它生成的每个文件的结构。

## 细节

- [后台任务](background-jobs/)
- [备份是怎么加密的](advanced/how-backups-are-sealed/)
- [Veloq 读写的文件](advanced/file-formats/)
- [设置界面，逐行讲解](advanced/settings-reference/)
- [权限](advanced/permissions/)
- [实验性功能](advanced/experimental-features/)
