---
title: ルートとセクション
description: 何度も走る道を Veloq がどうやって見つけるか、見つけた道をどう使うか。
sidebar:
  order: 1
translatedFrom: bd6185168579224bc0bbe2577f8edaa4b7092c10
claims:
  - says: Routes and sections are found on the phone, from the GPS tracks already in your library.
    proof: modules/veloqrs/rust/tracematch/src/sections/mod.rs
  - says: A route groups whole activities that follow the same path.
    proof: modules/veloqrs/rust/tracematch/src/grouping.rs
---

同じ道を、あなたは何度も走っています。Veloq は、それに気づきます。

**ルート**は、2 回以上走った 1 回分のお出かけ全体です。たとえば日曜のいつものループです。**セクション**は、お出かけの中で何度も通る道の一部です。たとえば、街を出るときの坂です。ルートは「このアクティビティは、ほかと比べてどうだった?」に答えます。セクションは「あの坂、毎回どうだった?」に答えます。

どちらもスマホの中で、すでにある軌跡から計算されます。見つけるために、何かをどこかへ送ることはありません。

## まずはここから

- [5 分でわかる](in-five-minutes/): 何が見えるか、どこをタップするか。
- [セクションの読み方](reading-a-section/): タイム、記録、トレンド。
- [セクションを直す](fixing-a-section/): 名前の変更、トリミング、統合、オフにする。
- [セクションやルートが変わるとき](when-a-section-changes/): 線が動く、分かれる、まとまる、消える理由と、その読み方。
- [ルートをたどる](following-a-route/): 保存したルートを走って、スマホが記録をつけます。

## 詳しい話

方法と数値が知りたいときのための項目です。

- [セクションの見つけ方](advanced/how-sections-are-found/)
- [ルートのマッチング方法](advanced/how-routes-are-matched/)
- [タイムが記録になるとき](advanced/when-a-time-is-a-record/)
- [チューニング](advanced/tuning/)
- [定数](advanced/constants/)
