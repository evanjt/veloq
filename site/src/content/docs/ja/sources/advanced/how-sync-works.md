---
title: 同期のしくみ
description: 各ソースが何を取り込むか、どこまでさかのぼるか、どのくらいの頻度で再び問い合わせるか、何が止めるか。
sidebar:
  order: 2
translatedFrom: cb6dcabe7bee9e606a2781807bbced5aa6d26ea7
claims:
  - says: The calendar step reads a window around today in full on every sync and an index of the whole calendar once a day.
    proof: modules/veloqrs/rust/veloqrs/src/net/sync/calendar.rs#CALENDAR_DAYS_ON
  - says: The intervals.icu sync pulls a window of activities that starts at the default range, and an ask for an older window widens it.
    proof: modules/veloqrs/rust/veloqrs/src/net/sync/steps.rs#ACTIVITY_DAYS
  - says: Wellness is asked in requests of one length, back to the oldest stored activity.
    proof: modules/veloqrs/rust/veloqrs/src/net/sync/steps.rs#WELLNESS_DAYS
  - says: The five newest activities are made ready first, with their detail, tracks and intervals, so they open with no network.
    proof: modules/veloqrs/rust/veloqrs/src/net/sync/windows.rs#ready_newest_activities
  - says: Each sync step is independent, so one failing endpoint does not cost the others their data, and a 401 ends the whole run.
    proof: modules/veloqrs/rust/veloqrs/src/net/sync/steps.rs#perform_sync_from
  - says: An offline device sends nothing, and a refusal's cooldown defers the sync until it lifts.
    proof: modules/veloqrs/rust/veloqrs/src/net/sync/manager.rs#sync_hold
  - says: A pull to refresh may start a sync that is otherwise waiting out its own spent allowance, but not one waiting out a refusal's cooldown.
    proof: modules/veloqrs/rust/veloqrs/src/net/sync/manager.rs#sync_hold
  - says: A body the server answers 404 or 410 for is not asked for again until the app next starts.
    proof: modules/veloqrs/rust/veloqrs/src/net/sync/windows.rs#KNOWN_ABSENT_BODIES
  - says: Garmin is asked for the activities since a stored day, looking back over an overlap, and downloads only the originals the device does not already hold.
    proof: modules/veloqrs/rust/veloqrs/src/net/garmin/pull.rs#OVERLAP_DAYS
  - says: A Garmin backfill walks back a month at a time to the oldest activity and keeps the month it has finished, so a stop resumes at the next one.
    proof: modules/veloqrs/rust/veloqrs/src/net/garmin/pull.rs#CURSOR
  - says: Every pass asks Garmin for wellness from the trailing week, or from the newest day a pass stored a figure for when that is further back, reaching no more than a year back. A gap left by time away is asked for on the next pass.
    proof: modules/veloqrs/rust/veloqrs/src/net/garmin/pull.rs#WELLNESS_WATERMARK
  - says: Garmin wellness is also walked a year further back each pass until two years in a row answer empty or the oldest activity's day is reached.
    proof: modules/veloqrs/rust/veloqrs/src/net/garmin/pull.rs#WELLNESS_EMPTY_YEARS_TO_STOP
  - says: A background check lists only Garmin's last local days, downloads and announces the activities the library lacks, and moves no watermark, cursor or failure count.
    proof: modules/veloqrs/rust/veloqrs/src/net/garmin/pull.rs#LIGHT_CHECK_DAYS
  - says: An activity typed in on Garmin has no file, so it is stored from its list entry without a download, and a held Garmin activity takes the name and sport Garmin lists for it unless you edited them in Veloq. A deletion on Garmin is not followed.
    proof: modules/veloqrs/rust/veloqrs/src/net/garmin/ingest.rs#follow_listed_into
  - says: A Garmin pass stops after five downloads in a row fail.
    proof: modules/veloqrs/rust/veloqrs/src/net/garmin/pull.rs#FAILURES_TO_STOP
  - says: Garmin's own pace and refusals are kept by one lane, and a refusal makes the pass wait the hold out and go on.
    proof: modules/veloqrs/rust/veloqrs/src/net/garmin/pull.rs#WAIT_STEP
  - says: A recording is queued for upload to intervals.icu, retried automatically with a doubling wait that has a cap, then parked as failed and kept.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/ride_uploads.rs#MAX_AUTO_RETRIES
  - says: Removing a source disables it and stamps it, and the activities and figures it brought stay.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/library/sources.rs
---
各ソースは、それぞれのやり方でデータを持ち込みます。どれも Veloq 専用のサーバーを必要としません。スマホがソースに問い合わせ、答えを保存します。

## intervals.icu

同期はスマホ上で動き、アプリが読むステータスを通じて報告します。複数のステップがあり、それぞれ独立しています。1 つのリクエストが失敗しても、ほかのステップは、受け取ったものを保存します。サインインが拒否されると、あとのステップは成功しないので、実行は終わります。

アクティビティのステップは、既定で直近 {{fact sync.activityDays}} 日を取り込み、もっと古い期間を求めるとウィンドウが広がります。ウェルネスは {{fact sync.wellnessDays}} 日分ずつのリクエストで取り込まれ、保存されている最も古いアクティビティまでさかのぼります。

カレンダーのステップは、同期のたびに、{{fact sync.calendarDaysBack}} 日前から {{fact sync.calendarDaysOn}} 日先までを丸ごと読むので、intervals.icu で行った対応づけや編集がスマホに届きます。1 日に 1 回、またはカレンダーを更新したときに、カレンダー全体の軽い索引が、その範囲の外のイベントを見つけます。なくなったイベントは残り、これから先のものとしては描かれなくなります。**{{label planExchange.switch}}** がオンなら、そのあとのパスで、送るべきものを送り、変わったものを読み戻します。[計画のやりとり](../../exchanging-plans/)をご覧ください。

最新の 5 件のアクティビティは、詳細、トラック、インターバルとあわせて先に準備されるので、最初の画面が出た時点で、どれもネットワークなしで開けます。

### 同期が待つとき

- ネットワークがないときは、何も送られません。接続が戻ったことが、再び問い合わせるきっかけになります。
- サービスに拒否されたあとは、同期はクールダウンを待ちます。
- 同期が自分のリクエストの割り当てを使い切ったときは、再起動しても、同じ場所で止まるので早くは始まりません。引っ張って更新すれば始まります。
- サービスが存在しないと言う本体（404 や 410）は、同期のたびではなく、アプリの起動のたびに 1 回だけ問い合わせます。

## Garmin

Garmin キーは、何回かのパスで、アクティビティをスマホに取り込みます。1 回のパスは、最後に一覧した日以降のアクティビティを求め、さらに {{fact garmin.overlapDays}} 日さかのぼって見ます。アクティビティは、行ってから何日もあとにアップロードされることがあるからです。スマホがすでに持っているアクティビティは、再度ダウンロードしません。

最初のパスは {{fact garmin.firstWindowDays}} 日を一覧します。その後ろでバックフィルが、1 か月ずつ、最も古いアクティビティまでさかのぼります。終えた月は保存されるので、アプリが止まっても、次のパスは次の月から始まり、途中だった月は、保存済みのアクティビティを飛ばして、もう一度一覧されます。

Garmin のアプリで手入力したアクティビティには、ダウンロードできるファイルがないので、Garmin が一覧するそのエントリー、つまり名前、スポーツ、開始、時間、距離から保存します。各パスは、Garmin から取得して持っているアクティビティについて、Garmin が一覧する名前とスポーツも読み、そちらで行った名前やスポーツの変更に追従します。ただし、Veloq で編集した名前やスポーツは除きます。Garmin で削除したアクティビティはライブラリに残ります。パスは、一覧にないという理由で何かを削除することはなく、パスが一覧する日数より古いアクティビティへの変更には追従しません。

5 回続けてダウンロードが失敗すると、パスは止まります。そのとき Garmin はエラーを返しているからです。元ファイルが一度もダウンロードできない、あるいはデコードできないアクティビティは、あとのパスで再試行され、{{fact garmin.skipsToGiveUp}} 回であきらめます。Garmin がリクエストを拒否したときは、パスは保留が解けるのを待って続けます。

**{{label experimental.garminBackgroundCheck.title}}** がオンで、通知がオンで、Garmin キーがあるときは、バックグラウンドの起動が、パスの代わりに、もっと軽いチェックを行います。Garmin の直近のローカル日だけを一覧し、ライブラリにないアクティビティのうちまだニュースになるものの元ファイルをダウンロードして、保存し、知らせます。バックフィルは行わず、ウェルネスも求めず、ウォーターマーク、バックフィルのカーソル、アクティビティの失敗したパスの回数のどれも動かしません。そのため、次の完全なパスは、同じアクティビティがすでにあることを見つけて、それまでの続きから進みます。Garmin の保留に当たったチェックは、何も送りません。

ウェルネスは、ライブラリにほかのどのソースが提供していても、Garmin から来ます。Garmin は、夜の HRV と睡眠を翌朝に埋めるので、パスのたびに、直近 {{fact garmin.wellnessTrailingDays}} 日分をもう一度求めます。各パスは、2 年続けて空の答えが返るか、最も古いアクティビティの日に届くまで、さらに 1 年ずつさかのぼります。ある日にどのソースを表示するかは、別に決まります。[どの数値が採用されるか](../which-figure-wins/)にあります。

## インポートしたファイル

ファイルには上流がないので、同期するものはありません。ファイルは、インポートしたときに保存されます。

## 記録の送り出し

記録したアクティビティは、intervals.icu に送れます。キューに入り、失敗したアップロードは自動で再試行されます。待ち時間は、{{fact uploads.firstRetrySeconds}} 秒を基準に、試行のたびに倍になり、{{fact uploads.longestWaitMinutes}} 分で頭打ちになります。{{fact uploads.automaticRetries}} 回の自動試行のあと、失敗として保留され、あなたを待ちます。アップロードの失敗が、記録を失うことはありません。

## ソースを外す

ソースを外すと、それがそれ以上何かを加えることはなくなります。それが持ち込んだものは削除されません。アクティビティと数値はライブラリに残り、ソースを加え直せば、同じ行を使います。最後のしきい値、体重、プロフィールの詳細も保存されたままで、接続中のどのソースもウェルネスの日も数値を出さないときにだけ答え、ソースを加え直すと、先頭に戻ります。
