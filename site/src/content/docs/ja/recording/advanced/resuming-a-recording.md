---
title: 記録を再開する
description: 記録中のデータがどのくらいの頻度で保存されるか、ライドの途中でスマホが Veloq を閉じたときの動き、アクティビティが戻ってくるしくみ。
sidebar:
  order: 2
translatedFrom: 64fa1774c2f0085fe630be4ef1b66cce237b231b
claims:
  - says: A recording in progress is written to the phone on a timer, on each status change and each lap, and when the app leaves the screen.
    proof: src/features/recording/lib/recordingSession.ts#armBackups
  - says: Where a timer cannot run in the background, each location batch, or indoors each sensor notification, writes the backup instead.
    proof: src/features/recording/lib/backgroundLocation.ts
  - says: The interval between backups is a constant.
    proof: src/features/recording/lib/constants.ts#BACKUP_INTERVAL_MS
  - says: The offer to resume is a card on the record screen, made only there, and only to a signed-in athlete.
    proof: src/features/recording/lib/interruptedRecording.ts#promptInterruptedRecording
  - says: A backup of an activity the library already holds is deleted instead of offered.
    proof: src/features/recording/lib/interruptedRecording.ts#promptInterruptedRecording
  - says: Later leaves the backup and its notice in place, so the next visit offers the activity again.
    proof: src/features/recording/lib/interruptedRecording.ts#promptInterruptedRecording
  - says: A restored activity comes back paused, with the time since the last save credited as paused time.
    proof: src/features/recording/lib/restoreRecordingBackup.ts#restoreRecordingBackup
  - says: An activity that auto-pause paused stays auto-paused, and resumes when the rider sets off.
    proof: src/features/recording/lib/restoreRecordingBackup.ts#restoreRecordingBackup
  - says: A headless location batch keeps a recording activity recording.
    proof: src/features/recording/lib/restoreRecordingBackup.ts#restoreRecordingBackup
  - says: Android shows a notification on the Interrupted recordings channel, and the iPhone card says recording stopped once it goes stale.
    proof: src/features/recording/lib/recordingNotification.ts
  - says: The iPhone card goes stale after a fixed time without a refresh.
    proof: src/features/recording/lib/constants.ts#LIVE_ACTIVITY_STALE_MS
  - says: After a stop the iPhone card stays on the lock screen for a fixed time with the final figures.
    proof: src/features/recording/lib/constants.ts#LIVE_ACTIVITY_ENDED_DISMISS_MS
  - says: Signing out stops an activity and holds it for the athlete who recorded it, and it reopens only for that athlete.
    proof: src/features/recording/lib/holdRecordingOnSignOut.ts#holdRecordingOnSignOut
---
スマホは、いつでもアプリを閉じることがあります。バッテリーセーバー、通話、メモリの逼迫などです。Veloq は、そうなってもアクティビティが失われないよう、記録を進行中に書き留めていきます。

## 何がいつ書かれるか

記録中、Veloq はアクティビティをスマホに保存します。

- {{fact recording.backupSeconds}} 秒ごと
- 状態が変わるたび。つまり、一時停止、再開、停止
- ラップごと
- アプリが画面から離れるとき

タイマーは、画面が止まると止まります。フォアグラウンドを離れたあとは、位置情報サービスからの位置のまとまりごとに、室内ではセンサーの値ごとに、バックアップが書かれます。そのため、強制終了で失うのは、書き込みが成功しているかぎり、アクティビティの 1 間隔分までです。書き込みが失敗したときは、記録画面がそう伝えます。そこから先は、強制終了されると、最後に成功した書き込み以降のすべてが失われるからです。

間隔が {{fact recording.backupSeconds}} 秒なのは、iOS が、画面を離れたあとのアプリに、作業を終えるための短い時間しか与えないからです。

{{diagram interrupted-ride-returns}}

## アクティビティが戻されるしくみ

次に**記録画面**を開いたとき、そしてそこでだけ、地図の上のカードが **{{label recording.resumePrevious}}** と尋ね、アクティビティがいつ始まったかと、移動時間がどれだけあったかを伝えます。ポップアップではなくカードなので、決めるあいだも画面は使えます。次の選択肢が出ます。

- **{{label recording.controls.resume}}**: アクティビティを開きます。
- **{{label recording.resumeLater}}**: 問いを閉じて、アクティビティは残します。次の起動で、また尋ねます。
- **{{label recording.discard}}**: バックアップを削除します。

Veloq が尋ねるのは、サインインしていて、ほかの記録が進行中でないときだけです。ライブラリがすでに持っているアクティビティのバックアップ（つまり、アプリが閉じる前にアクティビティが保存されていたもの）は、表示されずに削除されます。

## どの状態で戻るか

アクティビティは**一時停止**の状態で戻り、最後の保存からの時間は一時停止の時間として数えられるので、その間が移動時間に足されることはありません。2 つの場合は違います。

- **オートポーズ**が一時停止していたアクティビティは、オートポーズのままで、動き出せば、そのまま再開します。
- Android が、位置のまとまりを届けるためだけに Veloq を再び起動したときは、記録中だったアクティビティは、記録を続けます。あなたは動いていて、位置は自分の時刻を持っているからです。

再開を押すと、同じアクティビティが、同じラップ、同じデータフィールド、たどっていたルートのまま続きます。

## アプリの外で知らせる

- **Android。** システムがプロセスを終了させた場合、**{{label recording.interruptedNotice.channel}}** チャンネルの通知が **{{label recording.interruptedNotice.title}}** と伝え、タップすれば再開することも伝えます。
- **iPhone。** ライブアクティビティは、Veloq が生きているあいだ、{{fact recording.liveActivityRefreshSeconds}} 秒ごとに更新されます。{{fact recording.liveActivityStaleSeconds}} 秒更新がないと、カードはクロックを止めます。GPS のアクティビティは、位置の更新が Veloq を起こし続けるので、**{{label recording.interruptedNotice.card}}** と表示されます。室内のアクティビティは、ロックされたスマホで記録中でも Veloq が一時停止されることがあるので、カードは **{{label recording.interruptedNotice.cardPaused}}** と表示し、更新が止まったことだけを伝えます。筋トレのカードは、記録が止まったとは決して言いません。エンジンが種目を保持していて、種目と次のセット、休憩のカウントダウンだけが消えるからです。何も言わないカードは、ずっと記録していたアプリへあなたを向かわせてしまうので、余裕を広く取っています。
- iPhone でアクティビティを止めたあと、カードは、最終的な数値をロック画面に最大 {{fact recording.liveActivityEndedMinutes}} 分保持し、**{{label recording.endedCard}}** と表示します。

## ライドの途中でサインアウトする

アクティビティは、それを始めたアスリートのものです。1 つのあいだにサインアウトすると、Veloq はそれを止めて、そのアスリートのために保管します。再び提示されるのは、そのアスリートがサインインしたあとだけで、別のアカウントには決して提示されません。
