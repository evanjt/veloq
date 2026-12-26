---
title: Connect
description: コンピュータのブラウザやターミナルから、スマホのライブラリを読んだり編集したりする機能と、その詳細です。
sidebar:
  order: 6
translatedFrom: 5960fb1c886d1298699b9102b0cdf7eea537ff0f
claims:
  - says: Connect is not behind an experimental switch, and its row in Settings is always shown.
    proof: src/features/settings/screens/SettingsTabScreen.tsx
  - says: There is no account, no cloud copy and no login on the Connect page; the phone answers over one encrypted channel.
    proof: web/connect/index.html
---

Connect を使うと、ライブラリはスマホに置いたまま、コンピュータからライブラリを見たり変更したりできます。アカウントも、Veloq のサーバー上のコピーもありません。ページ、`veloq` コマンド、Python パッケージは、それぞれ2つの端末のあいだの暗号化された1本の通信路で、あなたのスマホに直接問い合わせます。

ページは veloq.fit/connect にあります。スマホでコードをスキャンして連携します。

## まずはここから

- [コンピュータを連携する](linking-a-computer/): コードをスキャンし、コンピュータにできることを選び、連携を解除します。
- [Connect を見て回る](a-tour-of-connect/): 各ページと、広い画面で増えること、スマホだけに残るものを紹介します。
- [コンピュータで取り込みと書き出し](import-and-export-on-a-computer/): アクティビティのフォルダを取り込んだり、ライブラリを書き出したりします。
- [連携がうまくいかないとき](when-the-link-does-not-form/): 各メッセージの意味を説明します。

## 詳細

分析ページが何を計算するか、検出ラボがどう設定を試すか、連携を通るもの、自分用のリレーの動かし方、そしてキーについてです。


- [分析ページ](advanced/the-analysis-pages/)
- [検出ラボ](advanced/the-detection-lab/)
- [連携が送るもの](advanced/what-the-link-sends/)
- [自分用のリレーを動かす](advanced/running-your-own-relay/)
- [キーボードショートカット](advanced/keyboard-shortcuts/)
