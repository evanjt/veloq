---
title: 通知とその送信内容
description: Veloq が出せる通知、通知を受けられるライブラリ、通知の文の選ばれ方、スマホを離れるもの。
sidebar:
  order: 4
translatedFrom: b0585f916a2ec30018ccb43de0de7a857e8ac7cd
claims:
  - says: A library that is signed in to intervals.icu with OAuth gets pushes from a server, and a Garmin library has local alerts only, when the phone itself pulls an activity.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/library/capabilities.rs
  - says: A library signed in by a personal API key, a files-only library and the demo have no activity notifications.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/library/capabilities.rs
  - says: An activity the phone pulls itself is announced only when it started recently.
    proof: modules/veloqrs/rust/veloqrs/src/push/pulled.rs#ANNOUNCE_WITHIN
  - says: Each activity alerts once, and a later finding replaces the entry only while it is still in the tray, without a sound.
    proof: modules/veloqrs/rust/veloqrs/src/push/runs.rs#posts_again
  - says: The sentence is built on the phone, and the first of the achievements that holds is used.
    proof: modules/veloqrs/rust/veloqrs/src/notifications.rs#pick_highlight
  - says: A slower or faster finding against usual compares the activity's own time with its usual on that route or section and claims nothing inside a dead band.
    proof: modules/veloqrs/rust/veloqrs/src/stats/trend.rs#gap_to_usual
  - says: The usual counts only efforts within a number of days before the activity, and with fewer than three of them there is no finding.
    proof: modules/veloqrs/rust/veloqrs/src/stats/trend.rs#TREND_REACH_DAYS
  - says: A section counts as found by an activity only when it was cut within a window after the activity arrived.
    proof: modules/veloqrs/rust/veloqrs/src/notifications/pooled.rs#NEW_SECTION_WINDOW_SECS
  - says: The body is cut to a number of characters, and a place name to a smaller number.
    proof: modules/veloqrs/rust/veloqrs/src/notifications.rs#NOTIFICATION_BODY_MAX
  - says: A strength session says which muscles it worked, whatever the two switches say.
    proof: modules/veloqrs/rust/veloqrs/src/notifications.rs
  - says: A fitness step counts only when FTP rises by at least a number of watts over a trailing window, on the first activity of the day it first holds.
    proof: modules/veloqrs/rust/veloqrs/src/notifications/pooled.rs#MIN_FTP_STEP_WATTS
  - says: A second alert for one activity is posted only when it says something new.
    proof: modules/veloqrs/rust/veloqrs/src/push/runs.rs#posts_again
  - says: The server keeps the athlete id, platform and push token for a limited time, and at most a number of devices for each athlete.
    proof: oauth-proxy/src/devices.ts#DEVICE_TOKEN_TTL_SECONDS
  - says: The push carries the event type, the athlete id and the activity id, and nothing else.
    proof: oauth-proxy/src/pushMessages.ts#pushDataFor
  - says: For a phone that registered a push key, the server seals those fields under it, and the phone opens them.
    proof: modules/veloqrs/rust/veloqrs/src/push/sealed.rs#open_sealed
  - says: Once the phone has opened a sealed push, it refuses a plain activity push until it next registers.
    proof: modules/veloqrs/rust/veloqrs/src/push/sealed.rs#read_push
  - says: The phone makes the push key and keeps it in its own secure storage.
    proof: src/shared/app/pushKey.ts#ensurePushKey
  - says: The server remembers an event it has handled, so a repeat is not pushed twice.
    proof: oauth-proxy/src/webhook.ts
  - says: Fitness, wellness, achievement and settings events sync quietly and show nothing.
    proof: oauth-proxy/src/webhook.ts
  - says: On an iPhone a notification extension rewrites the plain push into the sentence.
    proof: push/ios/VeloqPushExtension/NotificationService.swift
  - says: On an iPhone signed out of Veloq the plain line stands and a tap opens the app, not the activity.
    proof: push/ios/VeloqPushExtension/NotificationService.swift#fallback
---
Veloq の通知は、あなた自身のライブラリから、スマホ上で作られ、配信するサーバーには、その内容が見えません。このページでは、通知の種類、誰が受けられるか、文の選ばれ方、何が送られるかを挙げます。

## 種類

| 種類 | いつ | Veloq のスイッチが必要か | サーバーの関与 |
|---|---|---|---|
| 新しいアクティビティ | アクティビティが届いたとき | 必要 | intervals.icu の OAuth ではあり。Garmin ではなし |
| 記録中 | 記録しているとき | スマホの権限だけ | なし |
| 記録の中断 | ライドの途中で Android がアプリを閉じたとき | スマホの権限だけ | なし |
| 休憩の終わり | 筋トレのワークアウトで休憩が終わったとき | スマホの権限だけ | なし |
| リンクしたブラウザーが接続を求めている | ペアリング済みのブラウザーがスマホを起こしたとき | 独自のフロー | あり。不透明な ID で |

## アクティビティの通知を受けられるライブラリ

- **OAuth の intervals.icu。** サーバーがスマホに知らせるので、Veloq が閉じていても通知されます。
- **Garmin 接続。** ローカルのみで、トークンはスマホを離れません。スマホは、自分でアクティビティを取得したときにそれを知らせ、それはアプリが開いているあいだに行います。閉じているあいだは取得しません。アクティビティが数えられるのは、直近 {{fact recording.pulledRideHours}} 時間以内に始まったものだけです。最初の取得は何か月もさかのぼるので、それらは履歴であって、ニュースではないからです。
- **個人 API キーの intervals.icu。** なし。アプリは「{{label notifications.settings.requiresOAuth}}」と伝えます。
- **ファイルのみ。** なし。「{{label notifications.settings.requiresRideSource}}」
- **Apple ヘルスケア、Health Connect。** それだけではなし。通知できるソースと並んでいるときは、直近 {{fact recording.pulledRideHours}} 時間以内のヘルスのワークアウトも、起動やアプリへの復帰で読み込まれたときに知らされます。
- **デモ。** なし。

## オンにする

**{{label navigation.settings}}** を開き、**{{label notifications.settings.title}}** を開いて、**{{label notifications.settings.enable}}** を選びます。プッシュするソースの場合は、先にプライバシーの通知が出るので、**{{label notifications.privacy.accept}}** で承諾し、そのあとスマホ自身が権限を尋ねます。さらに 5 つのスイッチ、**{{label notifications.settings.sectionPr}}**、**{{label notifications.settings.fasterThanUsual}}**、**{{label notifications.settings.fitnessMilestone}}**、**{{label notifications.settings.slowerThanUsual}}**、**{{label notifications.settings.strengthSession}}** は、既定でオンです。

## 文の選ばれ方

Veloq は、アクティビティについて、次のリストを上から順に見て、成り立つ最初の行を使います。二重の波括弧の語は、Veloq が埋める名前や時刻を表します。

1. 名前のあるルートでの記録: 「{{label notifications.activityBody.routePr}}」。どれだけ速いかが分かっていれば、それも付く。
2. 1 つのセクションでの記録: 「{{label notifications.activityBody.sectionPr}}」。
3. 複数のセクションでの記録: 「{{label notifications.activityBody.sectionPrMany}}」。
4. 名前のないルートでの記録: 「{{label notifications.activityBody.routePrUnnamed}}」。
5. フィットネスのマイルストーン。
6. 名前のあるルートで、いつもより速い: 「{{label notifications.activityBody.fasterOnRoute}}」。
7. そのセクションの一部で、いつもより速い: 「{{label notifications.activityBody.sectionSummarySlower}}」。
8. 名前のあるルート、次に名前のあるセクションで、いつもより遅い: 「{{label notifications.activityBody.slowerOnRoute}}」、「{{label notifications.activityBody.slowerOnSection}}」。
9. アクティビティが見つけたセクション: 「{{label notifications.activityBody.newSection}}」。
10. それ以外は、アクティビティの名前の上に、そのままの「{{label notifications.activityRecorded.title}}」。

1 から 4 の行は **{{label notifications.settings.sectionPr}}** がオンであること、6 の行と 7 の行の速かった数は **{{label notifications.settings.fasterThanUsual}}** がオンであること、8 の行と 7 の行の遅かった数は **{{label notifications.settings.slowerThanUsual}}** がオンであること、9 の行は **{{label notifications.settings.newSection}}** がオンであることが必要で、スイッチがオフの行は飛ばして次の行へ進みます。筋トレのセッションの筋肉の行には、**{{label notifications.settings.strengthSession}}** がオンであることが必要です。ルートやセクションでの「いつも」は、そのアクティビティの直前の、同じ方向の 3 回の努力の中央値で、アクティビティより {{fact routes.trendReachDays}} 日を超えて古いものは数えず、アクティビティ自身のタイムをそれと比べます。そうした努力が 3 回に満たなければ「いつも」はなく、それについての行もありません。「いつも」から {{fact recording.notificationUsualDeadbandPercent}} % 以内、または 1 秒未満の差は、何も主張しません。7 の行には、2 つ以上のセクションのうち少なくとも 1 つが速かったことが必要で、「7 のうち 0」と書かれることはありません。余裕があるときは、同じ数が、ほかの行のあとにも付きます。たとえば「{{label notifications.activityBody.sectionPr}} · {{label notifications.activityBody.sectionSummary}}」のようにです。セクションがアクティビティによって見つかったと数えるのは、エンジンがそれをアクティビティの到着から {{fact recording.newSectionMinutes}} 分以内に切り出し、その上を通ったほかのすべてのアクティビティが、それより前に届いていたときです。タイトルは、**{{label notifications.activityPr.title}}**、**{{label notifications.activityFaster.title}}**、**{{label notifications.activityRecorded.title}}** です。本文は {{fact recording.notificationBodyMax}} 文字で切られます。これは Android のロック画面が、行を折りたたむまでに見せる長さにほぼ相当するからです。その中のルートやセクションの名前は {{fact recording.notificationPlaceMax}} 文字で切られ、本文がはみ出すときはもっと短くなります。ルートの照合がオフなら、ルートやセクションの行はありません。

筋トレのセッションは、2 つのスイッチがどうなっていても、**{{label notifications.activityBody.strengthMuscles}}** と伝えます。

### マイルストーン

- **FTP** が数えられるのは、直近 30 日で少なくとも {{fact recording.notificationFtpWatts}} W（既定。変更できます）上がったときです。その上昇が初めて成り立った日の最初のアクティビティで 1 度だけ伝えられ、同じ日の 2 つ目のアクティビティが繰り返すことはありません。
- **ランニングとスイミングのペース**は、トレンド表の不感帯を超えて、トレンドを改善した値の出た日に数えられます。この場合も、その日の最初のランかスイムだけが、これを運べます。

### アクティビティごとに 1 回の通知

各アクティビティは 1 回だけ通知します。Android では、通常のエントリーが出たあとに見つかった記録など、Veloq が何か新しいものを見つけたときは、エントリーがトレイにあるうちに、音なしで書き換えます。同一のエントリーが 2 度出ることはないので、消したエントリーが戻ってくることはありません。iPhone で、消したエントリーに新しいものが見つかったときにどうなるかは、まだ確認していないので、このページでは約束しません。

## スマホを離れるもの

{{diagram alert-is-posted}}

プッシュされるライブラリでは、スマホはサーバーに、**プッシュトークン、プラットフォーム、アスリート ID、プッシュキー**を渡します。プッシュキーは、スマホが 1 度だけ作り、自分の安全な保管場所に持つランダムなキーです。サーバーはこれらを {{fact recording.deviceTokenDays}} 日間保持し、その半分が過ぎてアプリが開かれたときに更新し、1 人のアスリートについて最大 {{fact recording.devicesPerAthlete}} 台のデバイスを保持します。

intervals.icu がサーバーにアクティビティを知らせると、サーバーはスマホに、イベント名、アスリート ID、アクティビティ ID を、スマホのプッシュキーで、送信時刻とあわせて封印して送ります。iPhone では、そのままの行のタイトルと本文も添えます。メッセージは Expo を通り、Apple か Google に渡ります。彼らに見えるのは、メッセージが送られたこと、その時刻、サイズで、宛先や、どのアクティビティかは見えません。キーを持っているのはサーバーなので、ID は配信する会社には隠れますが、サーバーには隠れません。キーを送らないバージョンのスマホには、封印されていないフィールドが届きます。サーバーは、処理したイベントを数分間覚えているので、繰り返しのイベントが 2 回プッシュされることはありません。**文がサーバーに置かれることはありません。**

スマホは、封印されたフィールドを自分で開きます。そのキーで開かないメッセージには、何もしません。Android は何も表示せず、iPhone はサーバーのそのままの行を、何も取得せず、開くアクティビティもなしで表示します。スマホが一度封印されたプッシュを開いたあとは、ID が封印されていないプッシュが届いても、同じ扱いにします。プッシュトークンとアスリート ID を知っていれば誰でも送れるからです。これは、スマホが次にサーバーに登録するまで続くので、キーを失ったサーバーが、スマホを黙らせたままにすることはありません。

- **iPhone。** サーバーは、そのままの「Activity Recorded」を送り、スマホの通知拡張が封印されたフィールドを開いて、それを文に書き換えます。アプリを強制終了したあとでも可能です。書き換えに失敗したときは、そのままの行が残ります。再起動してまだロックを解除していないスマホは、プッシュキーを読めないので、そのままの行を表示します。Veloq からサインアウトしたスマホでは、そのままの行が、指しているアクティビティなしで出るので、タップすると、ライブラリにないアクティビティではなく、アプリが開きます。
- **Android。** サイレントのプッシュがワーカーを起こし、ワーカーが文を作ります。資格情報のない古いバージョンによる登録には、代わりに目に見えるプッシュを送ります。強制停止のあと、アプリが再び開かれるまで、Android は何も配信しません。
- **フィットネス、ウェルネス、実績、設定のイベント**は、静かに同期され、何も表示されません。
- **通知をオフにする**と、トークンが削除されます。サーバーに届かなかったときは、アプリがそう伝え、どちらにしても、記録は {{fact recording.deviceTokenDays}} 日で失効します。

スマホは、Expo にもプッシュトークンを求めます。Veloq は iPhone 側をまだ端から端まで確認しておらず、iPhone では、1 回のアップロードに 2 つのエントリーが出ることがあります。
