---
title: 家用服务器的证书
description: 为什么家里的 WebDAV 或 Nextcloud 服务器可能通不过连接测试，以及怎么在手机上信任它的证书。
sidebar:
  order: 11
translatedFrom: 5d1c96b637075478f3e48224be471f5843fab8d8
claims:
  - says: Android trusts an authority installed on the phone for the backup server, and never for the app's own services.
    proof: src/plugins/with-plain-http-transport.js
  - says: A certificate the phone does not trust fails the connection test with its own message, and the form links to this page under it.
    proof: src/features/settings/components/WebdavConfigForm.tsx
  - says: A certificate from a public authority is trusted without installing anything, and the message says so.
    proof: src/features/settings/lib/autobackup/webdavTestMessage.ts
---

你在家里运行的 WebDAV 或 Nextcloud 服务器，可能用了手机不信任的证书。签发它的机构是手机从来没被告知过的。出现这种情况时，**Test connection** 会显示：

> This server's certificate is not trusted by this phone.

绕过去有两个办法。使用公共认证机构签发的证书，这样什么都不用安装。或者按下面的步骤，在手机上安装给你服务器证书签名的那个机构的证书。

## 在 Android 上

1. 把该机构的证书文件复制到手机上。
2. 打开 **Settings**，然后 **Security**，再 **Encryption and credentials**。
3. 选 **Install a certificate**，然后 **CA certificate**，再选这个文件。

Android 会把这样安装的机构信任用于你的备份服务器。它绝不会把它信任用于 Veloq 自己的服务，所以手机上的这个机构读不到应用与 intervals.icu 或 veloq.fit 之间的流量。

## 在 iPhone 上

1. 安装包含该机构证书的描述文件。在手机上打开文件，按提示操作。
2. 打开 **Settings**，然后 **General**，再 **About**，然后 **Certificate Trust Settings**，在那里把这个机构打开。

## 然后再测一次

在 WebDAV 表单上按 **Test connection**。如果仍然报证书问题，说明这个机构不是给服务器证书签名的那个，或者描述文件、证书文件没有装上。
