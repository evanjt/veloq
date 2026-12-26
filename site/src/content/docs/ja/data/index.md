---
title: あなたのデータ
description: ライブラリがどこにあるか、バックアップに何が入るか、Veloqが読み書きするファイル。
sidebar:
  order: 5
translatedFrom: dd9d5b4d7558ab1b7b8ce6ff3e61ffec9e4b32f0
claims:
  - says: The library is one SQLite file, routes.db, in the app's own storage, and no Veloq server holds training data.
    proof: src/shared/native/engine.ts
---

ライブラリは、スマートフォンの中にある1つのファイルです。バックアップ、書き出し、取り込みは、そのコピーを動かすだけで、どのコピーもあなたのもので、自由に開けます。このトピックは、その下にある詳細です。バックアップがどう封をされるか、アプリがスマートフォンに何を求めるか、作られる各ファイルの構造を説明します。

## 詳細

- [バックグラウンドのジョブ](background-jobs/)
- [バックアップはどう封をされるか](advanced/how-backups-are-sealed/)
- [Veloqが読み書きするファイル](advanced/file-formats/)
- [設定画面を行ごとに](advanced/settings-reference/)
- [権限](advanced/permissions/)
- [試験的な機能](advanced/experimental-features/)
