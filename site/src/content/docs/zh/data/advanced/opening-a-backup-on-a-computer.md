---
title: 在电脑上打开备份
description: 不用手机，只用恢复密钥和 veloq-unseal 命令，读取封存的备份或加密的导出。
draft: true
sidebar:
  order: 2
translatedFrom: 53e54d28e1d5098b1f66897a648e3f6cf76411be
claims:
  - says: veloq-unseal takes a backup folder, an encrypted export zip or one sealed file, and a folder to write to.
    proof: modules/veloqrs/rust/veloq-unseal/src/main.rs#USAGE
  - says: The recovery key is read from the VELOQ_RECOVERY_KEY variable, from a key file, or from a prompt, and never from the command line.
    proof: modules/veloqrs/rust/veloq-unseal/src/main.rs#read_key
  - says: It writes one FIT file for each activity, a record.json, an activity.json where there are recorded strength sessions and a wellness.json where the backup holds wellness rows.
    proof: modules/veloqrs/rust/veloq-unseal/src/carrier.rs#Report
  - says: The record has to sit beside the packs, because the recovery key's wrap is kept in it.
    proof: modules/veloqrs/rust/veloq-unseal/src/carrier.rs#NoRecord
  - says: An activity a pack holds only as the engine's own rows has no FIT file and is named at the end.
    proof: modules/veloqrs/rust/veloq-unseal/src/main.rs#rides_without_fit
  - says: The command exits 0 when nothing went wrong, 1 on a problem and 2 when it was used wrongly or no key was given.
    proof: modules/veloqrs/rust/veloq-unseal/src/main.rs#ExitCode
  - says: Each release lists the SHA-256 digest of every file it attaches in SHA256SUMS.
    proof: .github/workflows/release.yml#SHA256SUMS
---

读封存的备份，你不需要 Veloq，也不需要手机。你只需要这些文件和恢复密钥。`veloq-unseal` 是一个小命令，它能把备份打开，把你的活动写成 FIT 文件，大多数训练软件都能读。

它读的是备份位置里的内容，所以先把文件弄到电脑上：WebDAV 服务器的 **Veloq** 文件夹，Veloq 写入的那个文件夹，或者你在 **{{label backup.sectionExport}}** 里做的加密导出。Google Drive 的备份在只有 Veloq 能打开的隐藏文件夹里，所以那种情况请改做一份加密导出。每个文件是什么，见[备份是怎么封存的](../how-backups-are-sealed/)。

## 检查下载

每个版本都在 `SHA256SUMS` 里列出它附带的每个文件的 SHA-256 摘要。在你下载到的文件夹里，用下面的命令检查你有的文件：

```text
sha256sum --ignore-missing -c SHA256SUMS
```

以 `OK` 结尾的行，说明文件和发布版本时构建的一致。`FAILED` 表示文件在版本发布之后被改动或损坏了，所以用它打开备份之前请重新下载。

## 运行它

```text
veloq-unseal [--key-file FILE] INPUT OUTPUT_DIR
```

`INPUT` 是一个备份文件夹、一个加密导出的 zip 或一个封存文件，`OUTPUT_DIR` 不存在时会创建。恢复密钥从 `VELOQ_RECOVERY_KEY` 变量、`--key-file` 指定的文件或提示输入中读取。它从不从命令行取，因为进程列表和 shell 历史会把它留下来。密钥里的空格、连字符和大小写都不影响。

```text
export VELOQ_RECOVERY_KEY='ABCD EFGH IJKL MNOP QRST UVWX YZ'
veloq-unseal ~/Downloads/veloq-export-2026-12-18.sealed.zip ~/veloq-out
```

上面的密钥只是占位符，什么都打不开。

## 输出什么

- 每项活动一个文件，按备份里存的样子：原始文件，用它自己的扩展名（`.fit`、`.gpx`、`.tcx` 或 `.health.json`）。没有原始文件的活动，会得到一个用存储的行重新生成的 FIT 文件。和原始文件放在一起的另一个文件，会输出为 `<activity key>-<n>.<extension>`。
- `record.json`：你的路段名称、修改和设置，读自文件夹里最新的记录。文件夹会保留每一份记录，所以工具会说明它读了哪一份，以及跳过了多少份更旧的。同一个恢复密钥下另一个密钥 id 的记录，比如在新手机上恢复后留下的，会写进以该密钥 id 命名的单独文件夹。
- `activity.json`，在备份里有你录制的力量训练时。
- `wellness.json`，在备份里有健康数据行时。

压缩包里只以 Veloq 自己的行存着的活动，既没有原始文件，也没有 FIT 文件，所以不会写出属于它的任何东西，命令会在最后把这些列出来。任何被拒绝、缺失或与月份列表矛盾的东西，都会作为问题打印出来，命令以 1 退出。

## 它什么时候停下

| 它说 | 意思是 |
|---|---|
| No sealed record was found | 文件夹里有活动包，但没有记录。记录里带着密钥的包装，所以它必须和它们放在一起 |
| The recovery key does not open the sealed record | 密钥不对，或者它属于另一个资料库。更改密钥之前做的备份需要旧密钥 |
| Holds no sealed objects | 输入里没有封存文件 |

退出码：0 表示顺利运行，1 表示有问题，2 表示用法错误或没有给密钥。
