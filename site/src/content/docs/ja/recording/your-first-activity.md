---
title: はじめてのアクティビティ
description: フィードから記録を始める方法、動いている間に画面に出るもの、止めたあとに起きること。
sidebar:
  order: 2
translatedFrom: db2aa52b9a44cf4f142a78c7a21fb8b399514271
claims:
  - says: The record button is on the feed and is not shown while a recording is under way.
    proof: src/features/recording/components/RecordFAB.tsx#RecordFAB
  - says: Sports are offered in three modes, with GPS, indoors with no GPS, and logged by hand.
    proof: src/features/recording/lib/recordingModes.ts
  - says: A library signed in to intervals.icu, with a Garmin connection, with files only or in the demo can record, and only an intervals.icu library with write access uploads.
    proof: src/features/recording/hooks/useCanRecord.ts#useCanRecord
  - says: The review fills in a name from the time of day and the sport, and asks for a type and notes.
    proof: src/features/recording/hooks/useActivityNameGeneration.ts
  - says: The first save that could upload asks whether to upload recordings to intervals.icu, and the answer sets Auto-upload.
    proof: src/features/recording/lib/saveReviewedRecording.ts
  - says: A recording is saved on the phone first and uploaded after, and intervals.icu is the only place it is uploaded to.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/recording_destination.rs
  - says: The phone's copy of an uploaded recording is removed once the upload is confirmed, and the activity stays in the library as the synced one.
    proof: modules/veloqrs/rust/veloqrs/src/net/upload_recording/owed.rs
  - says: A recording is backed up on the phone while it runs, and an interrupted one is offered back on the record screen.
    proof: src/features/recording/lib/interruptedRecording.ts
---

記録にウォッチやセンサーは要りません。ウォーキング、ラン、サイクリングなら、スマホの GPS だけで十分です。同じ画面で、室内のセッションやテニスの試合も記録できます。

## 始める

**{{label navigation.feed}}** タブの丸いボタンをタップします。**{{label recording.startActivity}}** が開きます。

{{walk feed-record}}

チップからスポーツを選びます。最近使ったいくつかが先頭に並び、**{{label recording.moreSports}}** で全部の一覧が見られます。スポーツは次の 3 つのモードのどれかに属します。

- **GPS あり**（距離、速度、地図）。
- **室内**（ローラー台、トレッドミル、プール）：GPS は不要で、数値はセンサーがあればそこから取ります。
- **手動で記録**：開始ボタンを押すと、時計の代わりにフォームが開きます。入力した長さは **{{label recording.continue}}** をタップした時点で終わるので、アクティビティはその長さだけ前に始まったことになります。

そのあと、スポーツ名が書かれた開始ボタンをタップします。

どこにもサインインしていないときは、記録画面がまずサインインを求めます。Garmin にサインインしたライブラリ、ファイルのみのライブラリ、デモでも記録はできます。この場合、Veloq が送る先がないので、アクティビティは端末の中に残ります。

## 動いている間

画面には時計とそのスポーツ向けの数値が出て、GPS のアクティビティなら地図も出ます。ほかに選ばない限り、数値は、ペアリングしたセンサーと記録そのものが埋められるものです。速度かペース、距離、移動時間、獲得標高に、センサーがあれば心拍数、パワー、ケイデンスが加わります。数値を長押しすると、表示するものを変えられます。サイクリングのアクティビティで行った変更はサイクリングだけに効き、ランには別の設定が残ります。一時停止、ラップ、終了も同じ画面にあり、ロックをかけるとポケットの中でうっかり終了することを防げます。スマホをロックしたり別のアプリに切り替えたりしても、記録は続きます。どの画面からでも **{{label recording.returnToRecording}}** をタップすれば戻れます。

位置情報がどうフィルターされ、いつ停止が一時停止になるのかは、[GPS と自動一時停止](../advanced/gps-and-auto-pause/)にあります。

## 止めたとき

**{{label recording.reviewActivity}}** では、時間帯とスポーツから名前が入力されます。種類とメモを付けます。GPS トラックで止めるのが遅れたなら、地図の **{{label recording.trim}}** をタップして両端をトリミングします。そのあと、保存、再開、破棄のどれかを選びます。

Veloq はまず端末に保存します。アップロードできる保存が初めて起きたとき、**{{label recording.autoUploadQuestionTitle}}** と尋ねます。**{{label recording.autoUploadQuestionUpload}}** を選ぶと自動アップロードがオンになり、**{{label recording.autoUploadQuestionKeep}}** を選ぶと、自分で送るまで記録は端末に残ります。

intervals.icu がアップロードを確認すると、Veloq はそのアクティビティを読み戻して、自分の記録を削除します。ライブラリに残るのは同期されたアクティビティで、2 つ目のコピーではありません。

## 途中で切れたとき

記録は動いている間バックアップされています。スマホが再起動したり、システムが Veloq を閉じたりしても、記録画面を開けば再開を勧められます。[記録を再開する](../advanced/resuming-a-recording/)をご覧ください。
