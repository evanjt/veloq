---
title: バックグラウンドジョブ
description: バックグラウンドジョブ画面の一覧、ジョブのページの内容、実行の詳細が終わり方について伝えること。
sidebar:
  order: 1
translatedFrom: d72c8c94c93093a545cae302b9cd307bf0283775
claims:
  - says: The screen opens with a headline saying whether anything needs you and how many jobs run and wait, then lists what needs you, what runs, what waits and the recent runs that changed something.
    proof: src/features/settings/components/BackgroundJobsActivityBar.tsx#BackgroundJobsList
  - says: All jobs starts folded and lists every other job in groups, each with its last run or that it is not needed yet.
    proof: src/features/settings/components/BackgroundJobsActivityBar.tsx#BackgroundJobsList
  - says: A job's page shows its progress, what limits it, its errors grouped by reason and its last runs, and opens from the job's row.
    proof: src/features/settings/components/BackgroundJobPage.tsx#BackgroundJobPage
  - says: The limits section shows the share of the day's requests used, a hold, and the job it waits behind.
    proof: src/features/settings/components/BackgroundJobPage.tsx#Limits
  - says: Each error reason on a job's page opens the activities that failed for it.
    proof: src/features/settings/components/BackgroundJobPage.tsx#BackgroundJobErrors
  - says: Each run in the last runs opens a detail page for that run.
    proof: src/features/settings/components/BackgroundJobPage.tsx#RunRow
  - says: The backup reads running while it writes or sends a copy, waits while a destination is still owed one, and needs you only for a failure the Backup & restore screen names too.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/job_registry.rs
  - says: A destination that refuses the sign-in, is full or cannot be reached needs you at once, and one that did not answer only after three days.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/backup_destinations.rs
  - says: A run's detail shows why it ended, when it started and finished, how long it took, the counts of what it did in the job's own units, and its errors.
    proof: src/features/settings/components/JobRunDetail.tsx
  - says: A run ends because it finished, the day's share was used up, the server asked it to wait, the connection was lost, it was stopped, the app closed, some items were out of reach, or it failed with a reason.
    proof: src/features/settings/lib/runEnd.ts
  - says: A run's detail says how many items it left for a later run, or that it left none.
    proof: src/features/settings/lib/runEnd.ts#runLeftLine
  - says: A run recorded before the end was kept says the end was not recorded.
    proof: src/features/settings/lib/runEnd.ts#runEndLine
  - says: Working out activity figures works out each activity's best efforts, zone times, curve figures and map line from what is stored, and counts the activities still missing any of them.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/activity_figures.rs#owed_count
  - says: While the library copy is owed or running, the sync, section finding, the downloads and the figures wait on it by name, and the copy cannot be stopped.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/job_registry.rs#copy_holds
---

ほとんどの場合、あなたがすることはありません。Veloq は頼まれなくても作業をこなします。新しいアクティビティの取得、足りない計測データのダウンロード、セクションの検出、バックアップの書き出しなどです。バックグラウンドジョブ画面は、そのうちあなたの手が必要なものがあるかどうか、何が動いていて何が待っているかを教えてくれます。

## 画面を開く

バックグラウンドジョブのマークは、ホーム、フィットネス、インサイト、地図、設定のタイトルバーにあります。押すと、そこから伸びるバーがこの画面を開きます。

## 見出し

画面は1行の見出しから始まります。**{{label backgroundJobs.headlineNothing}}** は、あなたを待っているジョブがないことを意味します。そうでないときは、たとえば「1件のジョブが対応を待っています」のように表示されます。その下の2行目には、動いているものと待っているものの数が、たとえば「実行中 2、待機中 3」のように出ます。

{{walk background-jobs}}

## 各ブロックであなたに求めること

- **{{label backgroundJobs.needsYou}}**: 途中で止まったジョブ、またはGarmin のキーが拒否されて保留になっているジョブです。開いて、表示されている操作を使ってください。画面の中であなたに行動を求めるのは、ここだけです。
- **{{label backgroundJobs.runningNow}}**: いま作業中のジョブで、バーと件数が付きます。あなたがすることはありません。
- **{{label backgroundJobs.waitingBlock}}**: やることが残っていて、自動で再開するジョブです。その日のリクエスト枠がリセットされたとき、オンラインに戻ったとき、ほかのジョブが終わったときに動き出します。各行に、何を待っているかが書かれています。
- **{{label backgroundJobs.recent}}**: 何かを追加、変更、削除した直近3回の実行です。押すと、その実行が開きます。

ジョブが現れるのは1つのブロックだけです。一時停止したジョブは **{{label backgroundJobs.row.paused}}** と表示され、再開するまで「すべてのジョブ」の中に置かれます。

## すべてのジョブ

**{{label backgroundJobs.allJobs}}** は最初は折りたたまれています。開くと、ほかのジョブがすべて、**{{label backgroundJobs.group.syncAndDownloads}}**、**{{label backgroundJobs.group.sectionsAndRoutes}}**、**{{label backgroundJobs.group.libraryUpkeep}}**、**{{label backgroundJobs.group.maps}}**、**{{label backgroundJobs.group.backupsAndExports}}** のグループに分かれて並びます。各行には、そのジョブが最後に動いた時刻か、やることがなかった場合は「{{label backgroundJobs.notNeededYet}}」と表示されます。ずっと待機のままのジョブも多くあります。使っていない機能のジョブは、一度も動きません。

## アップデートや復元のあとで

**{{label backgroundJobs.group.libraryUpkeep}}** にある2つのジョブは、アップデートや復元で作業が残ったときだけ仕事があります。それ以外のときは休んでいます。

| ジョブ | 内容 |
| --- | --- |
| **{{label backgroundJobs.jobTitle.activityFigures}}** | Veloq がまだ保存していなかった頃のアクティビティについて、ベストエフォート、ゾーン別の時間、カーブの数値、地図の線を、すでにスマホにあるデータから計算します。バーはアクティビティ数を数えます。**{{label backgroundJobs.controls.runNow}}** で、すぐに開始できます。 |
| **{{label backgroundJobs.jobTitle.libraryCopy}}** | 再構築のあと、ライブラリの残りを移します。同期、セクション検出、ダウンロードはこれを待ち、各行にこのジョブの名前が出ます。止めることはできません。止めると、これが移している最中のものを、ほかのジョブがもう一度取得してしまうからです。 |

## ジョブのページ

行を押すと、そのジョブのページが開きます。最初にそのジョブの目的が書かれ、続いて次の内容が表示されます。

- **{{label backgroundJobs.page.progress}}**: 全体のうち何件のアクティビティが済んだか。実行中は、処理の速さと残り時間も表示されます。
- **{{label backgroundJobs.page.limits}}**: そのジョブが使った intervals.icu へのその日のリクエスト枠の割合とリセットの時刻、サーバーまたはリクエスト上限のために止まっているときの保留、そして待っている相手のジョブ。
- **{{label backgroundJobs.errors.title}}**: 何がうまくいかなかったかを、理由ごとにまとめて件数付きで表示します。理由を押すと、その理由で失敗したアクティビティが開きます。
- **{{label backgroundJobs.page.runs}}**: 直近の実行です。いつ動いたか、何をしたか、どう終わったか、どれだけかかったかが、それぞれ分かります。

Garmin の取り込みは、実行中に「一時停止」と「実行をキャンセル」が選べます。一時停止は再開するまで続き、再開すると、取り込みが届いた月から続きを進めます。「実行をキャンセル」はそのパスを終わらせ、何も保留にしません。Garmin がキーを拒否したときは、ページに Garmin のページへのリンクが出るので、そこでキーを入れ替えます。

各操作の働きは次のとおりです。

- **{{label backgroundJobs.controls.pause}}** は、再開するまでジョブがそれ以上リクエストしないようにします。
- **{{label backgroundJobs.controls.resume}}** は、止まったところから続けます。
- **{{label backgroundJobs.controls.runNow}}** は、順番を待たずにジョブをいま開始します。
- **{{label backgroundJobs.controls.cancelRun}}** は、次の安全な地点で実行を終わらせます。キャンセルで何が失われるかはジョブによって違います。キャンセルしたセクション検索は、ここまでの作業を捨てます。キャンセルしたバックアップは、書き込み中のファイルを捨てます。キャンセルした再構築は、次回の起動でもう一度動きます。キャンセルしたインポートは、すでに保存されたものを残します。
- **{{label backgroundJobs.controls.retryFailed}}** は、ジョブが諦めたアクティビティをもう一度取りにいきます。

押せない操作には、理由が書かれています。ジョブがほかのジョブを待っている、ルートの照合がオフ、やることがない、オフラインまたはサインアウト中、保留が表示された時刻まで続く、などです。

{{walk background-job-page}}

## バックアップ

バックアップのジョブは、Veloq がスマホ上にバックアップのファイルを書いている間と、各保存先にコピーを送っている間、動いています。ファイルを書き終えても終わりではありません。コピーを受け取っていない保存先があるかぎり、ジョブは完了と表示されません。

- コピーがまだ残っている間、ジョブは待機します。次の同期、起動、または再接続のときに、もう一度送られます。オフラインのときは、接続を待ちます。
- サインインを拒否する、容量がいっぱい、またはフォルダーやパスに届かない保存先は、すぐに対応が必要になります。ジョブは「対応が必要」のブロックに移り、その保存先の名前が出ます。
- 応答がなかった保存先は、3日間失敗が続いてはじめて対応が必要になります。一晩オフラインだったくらいでは、赤くなりません。バックアップと復元の画面も、同じ答えを出します。

「実行をキャンセル」は、いま取りかかっている保存先が済んだところで、送信も止めます。届かなかった保存先には、コピーがまだ残っています。

## 実行の詳細

実行を押すと、その詳細が開きます。

- **{{label backgroundJobs.run.why}}**: 実行が終わった理由と、あとの実行に残したもの、または何も残さなかったこと。
- **{{label backgroundJobs.run.when}}**: 開始と終了の時刻、かかった時間。
- **{{label backgroundJobs.run.counts}}**: 取りかかった数、追加、変更、除外、失敗の数が、アクティビティ、セクション、タイル、ファイルなど、そのジョブが数える単位で出ます。ジョブが数えない項目は表示されません。

同期は、追加したアクティビティと変更したアクティビティの名前を挙げ、intervals.icu からなくなったものを「除外」として数え、削除しかしなかった場合も実行として残します。削除されたアクティビティの名前は、そのアクティビティ自身の履歴に出ます。
- **{{label backgroundJobs.errors.title}}**: 残ったエラーで、ジョブのページと同じ表示です。

{{walk background-job-run}}

実行の終わり方は、次のいずれかです。

- {{label backgroundJobs.run.end.finished}}。
- {{label backgroundJobs.run.end.dayShareSpent}}。
- {{label backgroundJobs.run.end.serverWait}}。
- {{label backgroundJobs.run.end.offline}}。
- {{label backgroundJobs.run.end.stopped}}。
- {{label backgroundJobs.run.end.appClosed}}。
- {{label backgroundJobs.run.end.outOfReach}}。
- 失敗し、理由が示される。

Veloq が各実行の終わり方を記録するようになる前の実行には、「{{label backgroundJobs.run.end.unknown}}」と表示されます。
