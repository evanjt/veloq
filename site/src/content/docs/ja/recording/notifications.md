---
title: 通知
description: Veloq が送れるメッセージ、オンにする方法、サーバーを必要としないもの。
sidebar:
  order: 7
translatedFrom: 9a6b15eca663fc088a02ec6a4f9194a01e5c5f56
claims:
  - says: The plan reminder is one notification a day for the next 14 days, none for an empty day.
    proof: src/features/settings/lib/planReminder/planReminder.ts
  - says: Finish on the Android notification of a strength workout stops it and opens its review, as Finish on the workout screen does.
    proof: src/features/recording/lib/endStrengthSession.ts
  - says: Activity notifications need a library with a source that announces a new activity, and a personal API key, files only and the demo have none.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/library/capabilities.rs
  - says: The switch is off until the athlete turns it on, and the first time shows a privacy notice.
    proof: src/i18n/locales/en-GB.json#privacyHint
  - says: Recording, interrupted-recording and rest-over notifications need only the phone's own permission.
    proof: src/features/recording/lib/liveActivity/restAlert.ts
  - says: Personal bests, faster than usual, slower than usual, fitness milestones and strength sessions have their own switches.
    proof: src/i18n/locales/en-GB.json#strengthSession
  - says: Faster and slower than usual compare the activity with the three efforts before it in its direction, none older than a number of days.
    proof: modules/veloqrs/rust/veloqrs/src/stats/trend.rs#TREND_REACH_DAYS
---

Veloq は何種類かの通知を出します。ほとんどはオフのままで構いませんし、いくつかは私たちのサーバーを必要としません。

## アクティビティ通知をオンにする

**{{label navigation.settings}}** を開き、**{{label settings.groupCollects}}** の中の **{{label notifications.settings.title}}** を開きます。

{{walk settings-notifications}}

**{{label notifications.settings.enable}}** を選びます。プッシュを送るソースがある場合は、先にプライバシーの案内が出て、そのあとスマホ自身の許可を求められます。さらに 6 つのスイッチ、**{{label notifications.settings.sectionPr}}**、**{{label notifications.settings.fasterThanUsual}}**、**{{label notifications.settings.fitnessMilestone}}**、**{{label notifications.settings.slowerThanUsual}}**、**{{label notifications.settings.newSection}}**、**{{label notifications.settings.strengthSession}}** で、どの発見をメッセージにするかを選べます。オフにした種類は、ふつうのアクティビティ通知に戻ります。

「いつもより速い」と「いつもより遅い」は、同じルートまたはセクションで同じ向きだった、直前の 3 回の走りとアクティビティを比べます。アクティビティより {{fact routes.trendReachDays}} 日以上古い走りは数えません。そのため、長い休みのあとで比べる走りが 3 回未満になったアクティビティには、この種のメッセージは届きません。

通知には、OAuth でサインインした intervals.icu か、Garmin 連携が必要です。個人 API キー、ファイルのみのライブラリ、デモでは使えません。画面に、どれが当てはまるかが表示されます。

## スイッチのいらないもの

次のものは、スマホ自身の許可だけで動き、サーバーは関わりません。

- **記録中。** 記録している間の Android の通知、または iPhone の Live Activity です。押すと記録画面に戻ります。Android では、アクティビティには一時停止、ラップ、終了があり、筋トレには終了があります。終了を押すと記録が止まり、振り返りが開きます。
- **記録の中断。** アクティビティ中に Android が Veloq を閉じてしまったとき、再開を提案する通知が出ます。
- **休憩終了。** 筋トレで休憩が終わったときに、次のセットとともに知らせます。
- **今日の予定。** 毎日の計画のリマインダーです。**{{label planReminder.pageTitle}}** ページの **{{label planReminder.switch}}** でオンにするまではオフです。その日に計画したセッションとレースを知らせ、何もない日には何も言いません。スマホは次の 14 日分を持っているので、14 日間 Veloq を開かないと、開くまで止まります。**{{label planReminder.channelName}}** の下に届きます。詳しくは[トレーニングを計画する](../../fitness/planning/)にあります。

## 通知を作るために送られるもの

アクティビティ通知のために、スマホのプッシュトークン、あなたのアスリート ID、スマホが作った鍵が、限られた期間だけ私たちのサーバーに保存されます。プッシュには、イベントの種類と、その鍵で封をした ID が入っていて、文章そのものは入っていません。配信する会社に分かるのは、通知が 1 件送られたことだけで、誰宛てか、どのアクティビティかは分かりません。文章は、あなた自身のライブラリをもとに、スマホ上で作られます。全体の説明は[通知と送信内容](../advanced/notification-payloads/)にあります。
