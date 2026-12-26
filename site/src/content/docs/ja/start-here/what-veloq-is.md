---
title: Veloq とは
description: Veloq があなたのアクティビティで何をするのか、何を保存し、それをどこに置くのか。
sidebar:
  order: 1
translatedFrom: e2fd32820cba1e6ac70bc6ffe2fe224abffdfe19
claims:
  - says: The library is one database file in the app's own storage, and no Veloq server holds training data.
    proof: src/shared/native/engine.ts
  - says: The only Veloq server pieces are a sign-in relay at auth.veloq.fit and push device tokens.
    proof: src/features/auth/constants.ts#OAUTH
  - says: Sections and routes are found on the phone from tracks already in the library.
    proof: modules/veloqrs/rust/tracematch/src/sections/mod.rs
  - says: The app runs on Android and iOS at or above the stated versions.
    proof: app.json
---

Veloq はあなたのアクティビティを読み込んで、元の場所よりも細かく見せてくれます。地図に描き、ゾーンごとの時間を数え、何度も通る道や坂を見つけます。負荷、フィットネス、疲労、フォームは intervals.icu から来るので、intervals.icu のアカウントがなければ表示されません。

考え方はひとつです。数字はあなたのもので、あなたのスマートフォンの中にあります。

## 何を保存するか

すべては**ライブラリ**に入ります。アプリ専用の保存領域の中にある、1つのデータベースファイルです。アクティビティ、ウェルネス、区間、設定、そしてそれらから計算した結果が、すべてここにあります。Veloq のアカウントはなく、トレーニングを預かる Veloq のサーバーもありません。ホストしている小さな部品は2つだけです。intervals.icu のサインインを仕上げる中継(アプリの秘密鍵は持ちますが、あなたのデータは持ちません)と、通知があなたのスマートフォンを見つけるためのプッシュトークンです。

区間とルートも、すでに持っているトラックからスマートフォンの上で見つけます。[ルートと区間](../../routes-and-sections/)をご覧ください。

## アクティビティの入り口

ライブラリは複数の場所から満たせます。どれも必須ではありません。

- **intervals.icu**。いちばん情報が豊富な入り口です。Veloq は intervals.icu とは無関係です。予定のカレンダー、プロフィール、独自の数値が入ってきます。
- **Garmin のキー**。intervals.icu のアカウントなしで、Garmin のアクティビティを取り込みます。
- 取り込める**ファイル**。FIT、GPX、TCX、そしてアカウント全体のエクスポート。
- **Health Connect** や **Apple Health**。スマートフォンが対応している場合です。
- Veloq 自体で**記録**したアクティビティ。

次のページ、[入り口](../ways-in/)で、選び方を案内します。

## 必要なもの

Veloq は Android {{fact os.androidMin}} 以降と iOS {{fact os.iosMin}} 以降で動きます。

## 次に読むもの

まず見てみたいなら、[デモ](../the-demo/)をどうぞ。やりたいことが決まっているなら、[入り口](../ways-in/)へ。
