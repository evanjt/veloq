---
title: 在电脑上导入和导出
description: 把一个旧活动文件夹拖到页面上，或把整个资料库取出来：活动由手机处理，你只负责确认。
sidebar:
  order: 4
translatedFrom: 862b802f6f46dc1721a68d8ff9ede853f85f5cda
claims:
  - says: Importing needs the import right, and a browser linked without it says so and does nothing on a drop.
    proof: src/i18n/locales/en-GB.json#noRightTitle
  - says: The page reads FIT, GPX and TCX files, folders of them, and every archive and compressed file the phone's import opens, and sends an export's CSV and JSON index files with the activities in its folder.
    proof: web/connect/importFiles.ts
  - says: A whole-library export dropped on the page is restored as one, as it is when picked on the phone.
    proof: modules/veloqrs/rust/veloqrs/src/remote/import.rs#commit
  - says: The phone scans what was sent and shows a preview, and nothing is stored until the athlete confirms.
    proof: src/i18n/locales/en-GB.json#beforeStartBody
  - says: A transfer that breaks resumes where it stopped.
    proof: web/connect/upload.ts
  - says: A half-sent import is dropped after a day, and the phone keeps room free for itself.
    proof: modules/veloqrs/rust/veloqrs/src/remote/import.rs#STALE_AFTER
  - says: An archive over the size cap is built and then refused, so a big library is exported in parts.
    proof: modules/veloqrs/rust/veloqrs/src/remote/import.rs#MAX_BYTES
  - says: A sealed Veloq backup is not imported here; it is opened on the phone.
    proof: src/i18n/locales/en-GB.json#sealed
  - says: The open archive is not trimmed near home, and GPX and FIT files are trimmed as set on the phone.
    proof: web/connect/exportArchive.ts
  - says: The phone builds one export at a time for each device.
    proof: modules/veloqrs/rust/veloqrs/src/remote/export.rs
---

页面可以把文件放进你的资料库，也可以把资料库取出来。存储和写入由手机完成，页面是你选择和查看进度的地方。

无论导入还是导出，全程都要让 Veloq 在手机上保持打开并在前台。传输就是一次写入，而手机在锁屏或后台时会拒绝写入。

## 导入

打开 **资源库**，再点 **导入**，或者把文件拖到页面的任意位置。

{{walk connect-import}}

页面接受 FIT、GPX 和 TCX 文件、装着这些文件的文件夹，以及手机能打开的同类压缩包和压缩文件（ZIP、7z、TAR、gzip、bzip2、xz 和 Zstandard），包括从其他服务导出的文件。文件夹里会搜索活动文件，导出时和活动放在一起的 CSV 与 JSON 列表也会一并带上，所以每个活动保留导出时给它起的名字。Veloq 的资料库导出会被整个恢复，这会替换手机上的设置和名称，所以这条关联既需要编辑权限，也需要导入权限，并且这次恢复会作为一项修改列在这台电脑名下。

1. 拖入文件。它们会排队，但此时还没有发送任何东西。
2. 按 **开始**。页面会先检查手机已经有哪些文件，只发送其余的。
3. 手机会扫描这些文件并显示结果：新活动、补充你已有活动的文件、已经存在的、里面没有活动的文件，以及读不出来的文件。拖入的文件里如果同一个文件有两份，只算一次，第二份算作副本，绝不会算成“已存在”。
4. 看一下预览。按 **导入** 存入，或者直接离开，那就什么都不会存。
5. 结果会逐个文件列出：已存入、已存入但旁边可能有重复、里面没有活动，或者失败（附手机给出的原因）。手表的监测和睡眠文件里没有活动，所以绝不会算作失败。**打开新增的活动** 会带你去看新增的活动。

如果传输中途断了，会从断开的地方继续。发了一半的导入会在一天后被丢弃。

### 页面说不能导入时

没有导入权限就关联的浏览器会显示 **{{label connectPage.import.noRightTitle}}**，此时拖入文件不会有任何反应。

{{walk connect-import-no-right}}

权限是在浏览器关联时在手机上授予的，所以请重新关联，并允许导入。见[关联电脑](../linking-a-computer/)。

### 这里不能导入的东西

加密的 Veloq 备份会恢复整个资料库，所以要在手机的“备份与恢复”里打开，绝不在这里。力量训练要单独导入，作为保存的训练或已完成的训练。

## 导出

打开 **资源库**，再点 **导出**。

{{walk connect-export}}

选一种形式：

| 形式 | 内容 |
|---|---|
| **{{label connectPage.export.encrypted}}** | 与备份相同的加密对象。需要你的恢复密钥才能打开。 |
| **{{label connectPage.export.decrypted}}** | `library.json`、`record.json`、各种表格，以及每个活动一个文件夹，里面有它的数据、FIT 文件和原始文件。 |
| **{{label connectPage.export.gpx}}** | 每个有轨迹的活动一个 GPX 文件。 |
| **{{label connectPage.export.fit}}** | 每个有数据采样的活动一个 FIT 文件。 |
| **{{label connectPage.export.table}}** | 每个活动一行，保存为 CSV。 |

选择时间段和运动，或者从“活动”页里的选择进入，只导出那些活动。页面会显示预估大小。按 **{{label connectPage.export.build}}**，再选择保存位置。

GPX 和 FIT 文件会按手机上的设置，去掉每条轨迹靠近家的那一段。开放归档则不会：它包含未裁剪的轨迹和你家的位置，所以请把这个文件保密。[备份主题](../../backup-and-privacy/leaving-home-out/)讲了如何设置半径。

### 值得知道的限制

一次导出最大为 {{fact import.exportMaxGiB}} GiB。更大的资料库会先生成再被拒绝，所以请按时间段分次导出，再自己把几份合起来。手机对每台已关联的设备一次只做一个导出，自己的存储空间快满时也会拒绝。

浏览器可以直接保存到磁盘时，归档会直接流式写入。其他浏览器则先放在内存里，大的资料库可能放不下。
