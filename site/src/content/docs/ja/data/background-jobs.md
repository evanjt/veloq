---
title: バックグラウンドジョブ
description: バックグラウンドジョブ画面の一覧、ジョブのページの内容、実行の詳細が終わり方について伝えること。
sidebar:
  order: 1
translatedFrom: 93e30a2f78e88a8b4adebefce3ec1ff0c6138069
claims:
  - says: The screen opens with a headline saying whether anything needs you and how many jobs run and wait, then lists what needs you, what runs, what waits and the recent runs that changed something.
    proof: src/features/settings/components/BackgroundJobsActivityBar.tsx#BackgroundJobsList
  - says: All jobs starts folded and lists every other job in groups, each with its last run or that it is not needed yet.
    proof: src/features/settings/components/BackgroundJobsActivityBar.tsx#BackgroundJobsList
  - says: A job's page shows its progress, what limits it, its errors grouped by reason and its last runs, and opens from the job's row.
    proof: src/features/settings/components/BackgroundJobPage.tsx#BackgroundJobPage
  - says: A job's page has a Source section that names the service the job gets its data from, or says it works on the phone and asks no service, and says when the weather intervals.icu holds comes with the job's data.
    proof: src/features/settings/components/BackgroundJobPage.tsx#Source
  - says: The limits section shows the share of the day's requests used, a hold, and the job it waits behind.
    proof: src/features/settings/components/BackgroundJobPage.tsx#Limits
  - says: Each error reason on a job's page opens the activities that failed for it.
    proof: src/features/settings/components/BackgroundJobPage.tsx#BackgroundJobErrors
  - says: An activity a download failed on can be left alone from its row, and the ones left alone are counted at the foot of the errors, where each can be asked for again.
    proof: src/features/settings/components/JobErrorActivities.tsx#JobLeftAloneActivities
  - says: Each run in the last runs opens a detail page for that run.
    proof: src/features/settings/components/BackgroundJobPage.tsx#RunRow
  - says: The backup reads running while it writes or sends a copy, waits while a destination is still owed one, and needs you only for a failure the Backup & restore screen names too.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/job_registry.rs
  - says: A destination that refuses the sign-in, is full or cannot be reached needs you at once, and one that did not answer only after three days.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/backup_destinations.rs
  - says: A waiting backup row says how many copies are still to send, and a failed one names each destination it could not reach.
    proof: src/features/settings/components/BackgroundJobsActivityBar.tsx#JobRowView
  - says: The backup's page lists each destination as sent with its time or owed since a date, and Send again retries the copies owed.
    proof: src/features/settings/components/BackgroundJobPage.tsx#BackupDestinations
  - says: A run's detail shows why it ended, when it started and finished, how long it took, the counts of what it did in the job's own units, what it touched by name, and a row to the job's page.
    proof: src/features/settings/components/JobRunDetail.tsx
  - says: A run lists what it touched in groups, each with its true count, the first fifty and a row for the rest, and each row opens the section change, route, activity or recording it names.
    proof: src/features/settings/components/JobRunGroups.tsx#RunRow
  - says: A run's sections and routes are the changes written under its key, so a change made outside the run in the same second is not one of them.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/sections/history/pooled.rs#run_changes
  - says: A run's failures are its own failed items, and stay after a later run gets them through.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/job_runs/items.rs#run_failures
  - says: A job's page loads its older runs a page at a time.
    proof: src/features/settings/components/BackgroundJobPage.tsx#BackgroundJobPage
  - says: A run ends because it finished, the day's share was used up, the server asked it to wait, the connection was lost, it was stopped, the app closed, some items were out of reach, or it failed with a reason.
    proof: src/features/settings/lib/runEnd.ts
  - says: A run's detail says how many items it left for a later run, or that it left none.
    proof: src/features/settings/lib/runEnd.ts#runLeftLine
  - says: A rebuild whose counts wait on elevation says so in place of its counts.
    proof: src/features/settings/components/JobRunDetail.tsx
  - says: A run recorded before the end was kept says the end was not recorded.
    proof: src/features/settings/lib/runEnd.ts#runEndLine
  - says: Working out activity figures works out each activity's best efforts, zone times, curve figures and map line from what is stored, and counts the activities still missing any of them.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/activity_figures.rs#owed_count
  - says: While the library copy is owed or running, the sync, section finding, the downloads and the figures wait on it by name, and the copy cannot be stopped.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/job_registry.rs#copy_holds
  - says: The library check's page says when the last check ran and what it found, with the rebuilt indexes and SQLite's report lines behind Technical details.
    proof: src/features/settings/components/BackgroundJobPage.tsx#LibraryCheckSummary
  - says: The full log opens from the last row of the screen and lists every run with the changes it made, every change no run made, the alerts for new activities, the Garmin checks, the rebuilds, the updates, the restores and the clears of derived data, newest first, by day.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/screens/full_log.rs#library_log
  - says: The full log narrows to sections, routes, activities, downloads, backups or problems, and hides what changed nothing until its switch is on.
    proof: src/features/settings/components/LibraryLog.tsx#LibraryLog
  - says: A job's page opens the full log on that job's runs alone.
    proof: src/features/settings/components/BackgroundJobPage.tsx#BackgroundJobPage
  - says: The full log says when it begins, and a restored backup starts it again.
    proof: src/features/settings/components/LibraryLog.tsx#LibraryLog
  - says: The original files job says why it downloads and says a wait once, under the title, with the share it spent shown under Limits.
    proof: src/features/settings/components/BackgroundJobPage.tsx#pageWaitLine
---

ほとんどの場合、あなたがすることはありません。Veloq は頼まれなくても作業をこなします。新しいアクティビティの取得、足りない計測データのダウンロード、セクションの検出、バックアップの書き出しなどです。バックグラウンドジョブ画面は、そのうちあなたの手が必要なものがあるかどうか、何が動いていて何が待っているかを教えてくれます。

## 画面を開く

バックグラウンドジョブのマークは、ホーム、フィットネス、インサイト、地図、設定のタイトルバーにあります。押すと、そこから伸びるバーがこの画面を開きます。

## 見出し

画面は1行の見出しから始まります。**{{label backgroundJobs.headlineNothing}}** は、あなたを待っているジョブがないことを意味します。そうでないときは、たとえば「1件のジョブが対応を待っています」のように表示されます。その下の2行目には、動いているものと待っているものの数が、たとえば「実行中 2、待機中 3」のように出ます。

{{walk background-jobs}}

## 各ブロックであなたに求めること

- **{{label backgroundJobs.needsYou}}**: 途中で止まったジョブ、Garmin のキーが拒否されて保留になっているジョブ、または自分でオフになった自動の Garmin 差し替えです。開いて、表示されている操作を使ってください。画面の中であなたに行動を求めるのは、ここだけです。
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

- **{{label backgroundJobs.page.source.intervalsIcu}}**: Source セクションは、そのジョブがデータを受け取るサービスを示します。intervals.icu、Garmin、地図タイルサーバー、バックアップ用に選んだ場所のどれかです。サービスに問い合わせないジョブは、「{{label backgroundJobs.page.source.thisDevice}}」と表示されます。同期、読み取り値と標高のダウンロード、再取得には、「{{label backgroundJobs.page.source.weather}}」も表示されます。天気は、intervals.icu がすでに送ってくるアクティビティのデータの中に入って届きます。どのジョブも天気を別に問い合わせることはありません。
- **{{label backgroundJobs.page.progress}}**: 全体のうち何件のアクティビティが済んだか。実行中は、処理の速さと残り時間も表示されます。
- **{{label backgroundJobs.page.limits}}**: そのジョブが使った intervals.icu へのその日のリクエスト枠の割合とリセットの時刻、サーバーまたはリクエスト上限のために止まっているときの保留、そして待っている相手のジョブ。
- **{{label backgroundJobs.errors.title}}**: 何がうまくいかなかったかを、理由ごとにまとめて件数付きで表示します。理由を押すと、その理由で失敗したアクティビティが開きます。
- **{{label backgroundJobs.page.runs}}**: 直近の実行です。いつ動いたか、何をしたか、どう終わったか、どれだけかかったかが、それぞれ分かります。**{{label backgroundJobs.page.olderRuns}}** で、それより前の実行を読み込めます。

待ちは、タイトルの下に 1 度だけ書かれます。たとえば「今日のダウンロード枠は、ほかのアクティビティのデータに使い切られました。11:18 に再開します」のようにです。**{{label backgroundJobs.page.limits}}** には、使った割合とリセットの時刻が残り、押せない操作にはそれ自身の理由が付きます。

**{{label backgroundJobs.jobTitle.originalFiles}}** には、存在する理由が書かれています。バージョン 0.5 から、Veloq はすべてのアクティビティの元のファイルをあなたの端末に保存します。ライブラリのバックアップはあなた自身のものです。ファイルはバックグラウンドで少しずつ届き、ほかの処理がそれを待つことはありません。

### 失敗したアクティビティをそのままにする

ダウンロードできないままのアクティビティもあります。サーバーが毎回断る、またはファイルが読めない場合です。トラック、読み取り値、標高、元ファイルのダウンロードでは、エラー一覧のアクティビティごとに **{{label backgroundJobs.errors.leaveAlone}}** があります。そうすると、ジョブはそのアクティビティを取りにいかなくなり、エラーとして数えることもなくなり、**{{label backgroundJobs.controls.retryFailed}}** もそれを外します。何も削除されません。

そのままにしたアクティビティは、エラーの末尾に件数が出ます。その行を押すと一覧が開き、それぞれに **{{label backgroundJobs.errors.askAgain}}** があって、エラーの中へ戻せます。intervals.icu でそのアクティビティの新しい版が出ると、自動で戻ります。

Garmin の取り込みは、実行中に「一時停止」と「実行をキャンセル」が選べます。一時停止は再開するまで続き、再開すると、取り込みが届いた月から続きを進めます。「実行をキャンセル」はそのパスを終わらせ、何も保留にしません。Garmin がキーを拒否したときは、ページに Garmin のページへのリンクが出るので、そこでキーを入れ替えます。

**{{label backgroundJobs.jobTitle.garminSwap}}** の行が **{{label backgroundJobs.group.syncAndDownloads}}** の下に出るのは、実験的機能で Garmin アップデートを選んでいるあいだだけです。**{{label backgroundJobs.controls.pause}}** と **{{label backgroundJobs.controls.resume}}** は、Garmin のページと同じスイッチで、自動の差し替えをオフ・オンにします。**{{label backgroundJobs.controls.runNow}}** は、直近 48 時間の Garmin の取り込みをすぐに調べます。Garmin または intervals.icu が差し替えを断ると、スイッチは自動でオフになり、行は **{{label backgroundJobs.needsYou}}** に移り、ページに理由が書かれます。再開すると、またオンになります。

各操作の働きは次のとおりです。

- **{{label backgroundJobs.controls.pause}}** は、再開するまでジョブがそれ以上リクエストしないようにします。
- **{{label backgroundJobs.controls.resume}}** は、止まったところから続けます。
- **{{label backgroundJobs.controls.runNow}}** は、順番を待たずにジョブをいま開始します。キャンセルのあとにも、再構築、オフライン地図、記録のアップロードで表示されます。
- **{{label backgroundJobs.controls.cancelRun}}** は、次の安全な地点で実行を終わらせます。キャンセルで何が失われるかはジョブによって違います。キャンセルしたセクション検索は、ここまでの作業を捨てます。キャンセルしたバックアップは、書き込み中のファイルを捨てます。キャンセルした再構築は、**{{label backgroundJobs.controls.runNow}}** を押すか、次回の起動まで待ちます。キャンセルしたインポートは、すでに保存されたものを残します。
- **{{label backgroundJobs.controls.slowerPace}}** は、アップグレードの追いつき作業を、1 日の枠に収まる遅いペースに戻します。
- **{{label backgroundJobs.controls.retryFailed}}** は、ジョブが諦めたアクティビティをもう一度取りにいきます。
- **{{label backgroundJobs.controls.downloadMoreToday}}** は、元ファイルのジョブが、いつもの 1 日の量を超えて、今日の残りのリクエストを使えるようにし、すぐに 1 回分を始めます。その下の行に、あといくつ使うかが出ます。今日に余裕がないときは、グレーアウトされ、1 日がリセットされる時刻が出ます。元ファイルのページと、バックアップと復元の追いつきの下にあります。

押せない操作には、理由が書かれています。ジョブがほかのジョブを待っている、ルートの照合がオフ、やることがない、オフラインまたはサインアウト中、保留が表示された時刻まで続く、などです。

{{walk background-job-page}}

## バックアップ

バックアップのジョブは、Veloq がスマホ上にバックアップのファイルを書いている間と、各保存先にコピーを送っている間、動いています。ファイルを書き終えても終わりではありません。コピーを受け取っていない保存先があるかぎり、ジョブは完了と表示されません。

- コピーがまだ残っている間、ジョブは待機します。次の同期、起動、または再接続のときに、もう一度送られます。オフラインのときは、接続を待ちます。
- サインインを拒否する、容量がいっぱい、またはフォルダーやパスに届かない保存先は、すぐに対応が必要になります。ジョブは「対応が必要」のブロックに移り、その保存先の名前が出ます。
- 応答がなかった保存先は、3日間失敗が続いてはじめて対応が必要になります。一晩オフラインだったくらいでは、赤くなりません。バックアップと復元の画面も、同じ答えを出します。

バックアップ自身のページでは、**{{label backgroundJobs.page.destinations}}** に保存先が 1 つずつ並びます。コピーを受け取った保存先は、送信済みと時刻が出ます。コピーが残っている保存先は、日付からの未送信と出て、**{{label backgroundJobs.page.sendAgain}}** があり、残っているコピーをもう一度送ります。**{{label backgroundJobs.page.backupSettings}}** はバックアップの設定を開き、そこで保存先を選びます。

「実行をキャンセル」は、いま取りかかっている保存先が済んだところで、送信も止めます。届かなかった保存先には、コピーがまだ残っています。

## 実行の詳細

実行を押すと、その詳細が開きます。

- **{{label backgroundJobs.run.why}}**: 実行が終わった理由と、あとの実行に残したもの、または何も残さなかったこと。
- **{{label backgroundJobs.run.when}}**: 開始と終了の時刻、かかった時間。
- **{{label backgroundJobs.run.counts}}**: 取りかかった数、追加、変更、除外、失敗の数が、アクティビティ、セクション、タイル、ファイルなど、そのジョブが数える単位で出ます。ジョブが数えない項目は表示されません。標高を待っている再構築は、ダウンロードが終わるまで、数の代わりに **{{label backgroundJobs.run.countsOwed}}** と表示されます。

- **{{label backgroundJobs.run.size}}**: 部分に分かれて動くジョブでは、取り込んだ **{{label backgroundJobs.run.partLabel}}**（バックアップの記録、アクティビティ、ウェルネス、オフライン地図の地面、地形）と **{{label backgroundJobs.run.bytes}}** が、10 進の単位で出ます。ジョブのページの実行の行にも、同じ 2 つが 1 行で出ます。Veloq がそれを保存するようになる前の実行には、どちらも出ません。
- **{{label backgroundJobs.run.phases}}**: 手順ごとに時間を測った実行では、各手順が実行した順に、かかった時間とともに出ます。1 秒に満たない手順は、そう表示されます。

同期は、追加したアクティビティと変更したアクティビティの名前を挙げ、intervals.icu からなくなったものを「除外」として数え、削除しかしなかった場合も実行として残します。削除されたアクティビティの名前は、そのアクティビティ自身の履歴に出ます。
数の下に、実行が触れたものの名前が、種類ごと、したことごとのグループで出ます。**{{label backgroundJobs.run.groups.trigger}}** は、実行のきっかけになったアクティビティの名前です。実行が作った、切り直した、統合した、解消したセクションとルートは、それぞれの履歴から来るので、同じ秒に手で切り直したセクションはあなたのもののままで、実行の分としては並びません。各グループには、全体の件数と最初の 50 件が出て、**{{label backgroundJobs.run.showMore}}** で残りを読み込めます。

セクションを押すと、そのセクションの履歴のその変更そのものが開き、なくなったセクションでも開きます。ルート、アクティビティ、記録は、それぞれのページが開きます。そのあとで削除されたアクティビティは、名前が並びますが、何も開きません。

インポートのエラーには、ファイル自身の理由が書かれます。アクティビティではない、ルート、スキャン後に変更された、除外された、デコードできなかった、暗号化されている、大きすぎる、対応していない形式、のいずれかです。インポートに触れた実行は、そのインポートのエントリーを開きます。

失敗したものは、実行自身の一覧です。失敗した項目ごとに理由が付き、あとの実行がそれを通したあとも残ります。Veloq が各実行の触れたものを保存するようになる前の実行には、「{{label backgroundJobs.run.notListed}}」と表示され、代わりにその時点で残っていた **{{label backgroundJobs.errors.title}}** が出ます。

**{{label backgroundJobs.run.openJob}}** を押すと、操作のあるジョブのページに移ります。

{{walk background-job-run}}

実行の終わり方は、次のいずれかです。

- {{label backgroundJobs.run.end.finished}}。
- {{label backgroundJobs.run.end.dayShareSpent}}。
- {{label backgroundJobs.run.end.serverWait}}。
- {{label backgroundJobs.run.end.offline}}。
- {{label backgroundJobs.run.end.stopped}}。
- {{label backgroundJobs.run.end.appClosed}}。
- {{label backgroundJobs.run.end.outOfReach}}。
- {{label backgroundJobs.run.end.storageFull}}（オフライン地図の場合）。
- 失敗し、理由が示される。

Veloq が各実行の終わり方を記録するようになる前の実行には、「{{label backgroundJobs.run.end.unknown}}」と表示されます。

## ライブラリチェックの結果

ライブラリチェックのページは、前回のチェックについての 1 文から始まります。いつ実行したか、問題なしだったか、インデックスを再構築したか、ライブラリの決まりに反する行を見つけたか、破損を見つけたか、実行できず再試行するか、のどれかです。再構築したインデックスと SQLite が報告した行は、**Technical details** の奥にあります。

ライブラリの再構築で一部のアクティビティを残せなかったときは、そのページに行が出ます。タップすると、失われたものが日、スポーツ、ソースごとに並びます。

## 全ログ

画面の最後の行の **{{label backgroundJobs.log.open}}** を開くと、Veloq がしてきたことのすべてが、新しい順に日ごとにまとまって出ます。実行と、それが変えたセクション、ルート、アクティビティは 1 つのエントリーです。実行によらない変更は、それだけで 1 件になります。名前を付け替えたセクション、ソースが取り下げたアクティビティなどです。新しいアクティビティの通知、Garmin のチェック、再構築したライブラリのファイル、アプリのアップデート、復元したバックアップ、派生データの消去にも、それぞれ 1 行あります。

上のチップで、**{{label backgroundJobs.log.filter.sections}}**、**{{label backgroundJobs.log.filter.routes}}**、**{{label backgroundJobs.log.filter.activities}}**、**{{label backgroundJobs.log.filter.downloads}}**、**{{label backgroundJobs.log.filter.backups}}**、**{{label backgroundJobs.log.filter.problems}}** に絞り込めます。何も変えなかった実行や細かなものは、**{{label backgroundJobs.log.showQuiet}}** をオンにするまで目立たないところにあります。**{{label backgroundJobs.log.showOlder}}** で、表示中より前のエントリーを読み込めます。

エントリーを押すと、その対象が開きます。実行は詳細、セクション、ルート、アクティビティはそれぞれのページです。ライブラリにもうないものは、ただの文字で、何も開きません。

ジョブのページの最後には **{{label backgroundJobs.log.openJob}}** があり、そのジョブの実行だけでログを開きます。

最後の行には、ログがいつから始まるかが書かれます。ログはこの端末のライブラリのもので、どのバックアップにも入らないので、バックアップを復元するとログは最初からやり直しになります。サインアウトすると空になります。
