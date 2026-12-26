---
title: Health Connect
description: Android スマホのアプリから、Health Connect を通してワークアウトとウェルネスを取り込みます。
sidebar:
  order: 5
translatedFrom: 0824fc0c0f65880eb2a9f2b6297346ee99cad2bd
claims:
  - says: Health Connect brings activities and wellness from apps on the phone.
    proof: src/features/settings/components/AddSourceSheet.tsx#DETAIL_KEY
  - says: Health Connect shares the last 30 days with Veloq unless past data is allowed, and the source's page says so.
    proof: src/i18n/locales/en-GB.json#historyLimit
  - says: The history grant is changed in the phone's settings, and Veloq reads it again when you return to the app.
    proof: src/features/settings/components/SourcesList.tsx#healthConnectHistoryHeld
  - says: Veloq declares read permissions for Health Connect and no write.
    proof: src/features/health/index.ts
  - says: Deleting a workout in the health app removes it from Veloq unless you have added to it.
    proof: src/i18n/locales/en-GB.json#healthDeleteRemoves
  - says: Health Connect is ranked among the wellness sources after intervals.icu and Garmin, and before Apple Health.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/wellness_resolve.rs#PRECEDENCE
---

Android では、Health Connect がスマホ上のアプリのワークアウトと毎日の数値の置き場所になっています。Veloq はそこから、ひとつのソースとして読み込みます。そのため、ウォッチのアプリやサイクリングのアプリで記録したアクティビティが、アカウントなしでライブラリに入ります。

## 追加する

アカウントページの **{{label sources.title}}** リストから、**{{label feed.emptyLibrary.addSource}}** で Health Connect を追加します。Veloq はまず、データの封をしたコピーをバックアップ先に送ってよいかを尋ね、そのあと Android が、共有するデータの種類を尋ねます。アクセスが許可されないと、ソースのページにそう表示され、スマホの設定への案内が出ます。Veloq は読むだけで、書き込みは宣言していません。

{{gallery sources-screen held}}

## 30 日間、許可すればそれ以上

初期設定では、Health Connect は直近 30 日分を共有します。それが上限である間は、ソースのページにそう表示されます。スマホの設定で過去のデータを許可して Veloq に戻ると、Veloq は許可を読み直し、古い履歴が入ってきます。

## 読み取りのたびにジョブになる

Health Connect が接続しているあいだ、同期とダウンロードの下にあるジョブ一覧に「健康データの読み取り」という行があります。読み取りは1回ごとに、その履歴の1回の実行になり、アクティビティをいくつ追加、変更、削除したかが付きます。ワークアウトが入ったあとで読み取りのウェルネス部分が失敗した場合、実行は理由とともに一部完了として終わり、ソースのページにも同じ理由が出ます。

## ワークアウトを削除する

ヘルスアプリでワークアウトを削除すると、Veloq からも消えます。ただし、あなたが何かを追加したものは別です。ソースを外すのは別の話で、ワークアウトはすべて残ります。

## ほかのソースと一緒に使う

intervals.icu と Garmin にデータがない日は、ウェルネスの数値が Health Connect から来ることがあります。順番は、Apple Health とファイルより前です。[どの数値が優先されるか](../advanced/which-figure-wins/)と[ソースを外す](../removing-a-source/)を見てください。
