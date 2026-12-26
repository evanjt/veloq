---
title: ケーブルでつなぐ Garmin ウォッチ
description: Android のスマホにつないだ Garmin ウォッチからアクティビティを直接読み取る方法、各メッセージの意味、できないこと。
sidebar:
  order: 4
translatedFrom: fb3b09860c309c4b0d2b4db0814d61ab3181f45d
claims:
  - says: Watch import is an experimental feature, off until turned on, and Android only.
    proof: src/features/settings/lib/experimentalFeatures.ts#EXPERIMENTAL_FEATURES
  - says: Veloq reads the watch and never writes to it.
    proof: src/features/settings/components/WatchImportPage.tsx
  - says: The watch screen says one line for each state of the watch, and offers the action that state allows.
    proof: src/features/settings/lib/watchImportLines.ts#watchImportAction
  - says: A watch that stays getting ready past the limit gets a line that says how to reseat it.
    proof: src/features/settings/lib/watchImportLines.ts#PREPARING_SLOW_MS
  - says: A read keeps going with Veloq closed or the screen left, and Cancel stops it after the file in hand.
    proof: modules/veloq-usb-watch/android/src/main/java/com/veloq/usbwatch/WatchReadService.kt
  - says: With the feature off, a listed watch posts one offer in the notification panel, and the phone's device list is the only thing read.
    proof: src/features/settings/lib/notifications/watchCableNotice.ts
  - says: The watch mark in the title bar shows while the feature is on, outside demo, on Android, with a watch on the cable.
    proof: src/shared/ui/WatchCableHeaderItem.tsx
  - says: The watch screen lists the files the library lacks, and counts those it probably holds already.
    proof: src/features/settings/lib/watchImport.ts#splitWatchAnswers
---

Garmin ウォッチは、充電ケーブル経由でアクティビティのファイルをスマホに渡せます。Veloq はそれを読み取り、ライブラリにないものだけを保存します。ウォッチが先にどこかへ同期する必要はありません。Garmin Connect に届かなかったランや、電波のない旅行先で便利です。

## 必要なもの

- Android のスマホと、ウォッチに付属のケーブル（スマホの端子が違う場合はアダプター）
- USB モードを**スマートフォン**または **MTP** にした Garmin ウォッチ（マスストレージは不可）
- 機能をオンにすること：設定の **{{label about.developer}}** グループで **{{label experimental.title}}** を開き、**{{label experimental.usbWatch.title}}** をオンにします

アカウントがまったくなくても、最初の画面に **{{label login.startWatch}}** の行があり、ケーブル経由でウォッチのアクティビティを取り込めます。{{label login.watchBrings}}

プレビュー機能なので、オンにするまではオフです。オフのまま Garmin ウォッチをつなぐと、通知パネルで一度だけ案内が出ます。タップするとオンになり、ウォッチ画面が開きます。この案内が読むのはスマホ自身の接続機器の一覧だけです。

## ウォッチを読み取る

ウォッチをつなぎます。ケーブルにつながっているあいだ、タイトルバーにウォッチのマークが出ます。それをタップすると、**{{label watchImport.title}}** という画面が開きます。

{{walk watch-import}}

初回は、ウォッチでアクティビティを保存し、先に同期を済ませてから **{{label watchImport.action.connect}}** をタップします。Android が Veloq にこの機器の使用を許可するか尋ねます。そのあと Veloq はウォッチのファイル一覧を読み、ライブラリにすでにあるものを除いて、残りを **{{label watchImport.listTitle}}** に表示します。いくつか選ぶか全部取り込むと、Veloq がコピーして、ほかのファイルと同じように取り込みます。

ウォッチの準備に最大 {{fact watch.gettingReadySeconds}} 秒かかることがあります。いじり始める前に 1 分待ってください。

読み取りは、画面を離れても Veloq を閉じても続きます。コピー済みのファイルは残るので、途中でケーブルを抜いても失うのは処理中のファイルだけです。**{{label watchImport.action.cancel}}** は、いま処理中のファイルのあとで止まります。

## 各メッセージの意味

| 画面の表示 | 意味 | 対処 |
|---|---|---|
| {{label watchImport.line.absent}} | スマホが認識できるものがケーブルにつながっていません。 | ケーブルが充電専用でなく、データ通信に対応しているか確認してください。 |
| {{label watchImport.line.preparing}} | ウォッチがスマホに向けて準備しています。 | 待ちます。 |
| {{label watchImport.line.preparingSlow}} | 時間内に応答がありませんでした。 | 表示のとおり、ケーブルを挿し直し、ウォッチの USB モードを確認してください。 |
| {{label watchImport.line.needsTap}} | Android がまだ Veloq を許可していません。 | {{label watchImport.action.connect}} をタップして許可してください。 |
| {{label watchImport.line.busy}} | ウォッチが自分のストレージを使っています（アクティビティの保存中など）。 | 待ってから、もう一度試してください。 |
| {{label watchImport.line.ready}} | 準備ができています。 | {{label watchImport.action.read}} をタップします。 |
| {{label watchImport.line.finished}} | 選んだファイルのコピーが済みました。 | ケーブルを外すか、もう一度読み取ります。 |
| {{label watchImport.line.stalled}} | 読み取りの途中でウォッチが応答しなくなりました。 | ケーブルを挿し直して、もう一度試してください。 |
| {{label watchImport.line.unsupported}} | Veloq はこのウォッチと通信できませんでした。 | USB モードをスマートフォンまたは MTP にしてください。 |
| {{label watchImport.line.off}} | 2 回続けて失敗したため、機能が自動でオフになりました。 | もう一度試すときは {{label watchImport.action.turnOn}} をタップします。 |

## 安全について

Veloq はウォッチから読み取るだけです。ウォッチに書き込むことも、ウォッチから削除することもありません。

ただし、ウォッチへの USB 接続は、相手が何であっても、ウォッチを再起動させたり、記録中のアクティビティを終了させたりすることがあります。つなぐ前に、アクティビティを保存し、ウォッチを同期してください。

## できないこと

- iPhone では使えません。
- スマホからドライブとして見えるウォッチには届きません。代わりにウォッチをスマートフォンまたは MTP モードにしてください。
- 読み取るのはアクティビティです。睡眠や心拍変動はすでにウォッチから消えていることがあるため、ケーブルではなく Garmin のキーやほかのソースから入ります。

ウォッチが持っているアクティビティは、[アクティビティの中身](../../activities-and-the-map/inside-an-activity/)の **{{label activity.places.title}}** の一覧に **{{label activity.places.watch.name}}** として出ます。Garmin のほかの経路は [Garmin](../garmin/) にあります。
