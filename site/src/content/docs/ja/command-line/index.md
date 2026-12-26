---
title: コマンドラインとスクリプト
description: veloq コマンド、ターミナルのダッシュボード、エージェントサーバー、Python パッケージ、リンク API、そしてその下にある詳細。
sidebar:
  order: 7
translatedFrom: e3de702ccbe93e041894c0beb3abea0d9d902106
claims:
  - says: The veloq command, the Python package and the Connect page all ask the phone over the same encrypted link, and no method deletes an activity.
    proof: web/connect/methods.json
  - says: The veloq command and the Python package are built in the tree but not yet published to a package index.
    proof: web/connect/linkPublished.json
---

`veloq` コマンドと Python パッケージは、Connect ページと同じ方法でスマートフォンのライブラリにアクセスします。2つの端末の間の1本の暗号化された経路を使い、アカウントも Veloq のサーバー上のコピーも要りません。このトピックは、その下にある詳細です。

どちらもまだパッケージインデックスには公開されていないので、これらのページにインストール用のコマンドはありません。どちらも Veloq のソースからビルドします。

## 詳細

- [veloq コマンド](advanced/the-veloq-command/)
- [ターミナルのダッシュボード](advanced/the-terminal-dashboard/)
- [エージェントにライブラリを渡す](advanced/giving-an-agent-your-library/)
- [Python とシェルでのスクリプト](advanced/scripts-in-python-and-a-shell/)
- [リンク API](advanced/the-link-api/)
