---
title: 自宅サーバーの証明書
description: 自宅のWebDAVやNextcloudサーバーで接続テストが失敗する理由と、スマートフォンでその証明書を信頼する方法。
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

自宅で動かしているWebDAVやNextcloudのサーバーが、スマートフォンの信頼しない証明書を使っていることがあります。その認証局は、スマートフォンに一度も渡されていないものです。そうなると、**Test connection**にこう表示されます。

> This server's certificate is not trusted by this phone.

回避する方法は2つあります。公的な認証局の証明書を使う方法なら、何もインストールしなくて済みます。もう1つは、サーバーの証明書に署名した認証局の証明書を、下の手順でスマートフォンにインストールする方法です。

## Androidの場合

1. 認証局の証明書ファイルをスマートフォンにコピーします。
2. **設定**、**セキュリティ**、**暗号化と認証情報**の順に開きます。
3. **証明書のインストール**、**CA証明書**を選び、ファイルを指定します。

この方法でインストールした認証局を、Androidはバックアップサーバーに対してだけ信頼します。Veloq自身のサービスに対しては信頼しないので、スマートフォンに入れた認証局が、アプリとintervals.icuやveloq.fitとの通信を読み取ることはできません。

## iPhoneの場合

1. 認証局の証明書が入ったプロファイルをインストールします。スマートフォンでファイルを開き、表示される案内に従います。
2. **設定**、**一般**、**情報**、**証明書信頼設定**の順に開き、そこでその認証局をオンにします。

## もう一度テストする

WebDAVのフォームで**Test connection**を押します。それでも証明書のエラーが出る場合は、その認証局がサーバーの証明書に署名したものではないか、プロファイルやファイルがインストールされていません。
