---
title: ウィジェットとショートカット
description: ホーム画面のウィジェット、その鮮度、そしてアプリの外から記録の準備ができた状態で Veloq を開く方法。
sidebar:
  order: 6
translatedFrom: dc940169f3ba9c1e62f4959bd3d53a6092cc527c
claims:
  - says: Every one-tap way into recording opens the record screen idle, so a tap in a pocket does not start a recording.
    proof: src/features/recording/lib/armCountdown.ts
  - says: On Android a Quick Settings tile opens an activity, and on iPhone a Control, Siri, Spotlight and Shortcuts can open one.
    proof: widget/android/java/RecordTileService.kt
  - says: A Control needs iOS 18, and Siri and Shortcuts offer a start phrase for the sports the athlete has recorded.
    proof: widget/ios/shared/VeloqAppShortcuts.swift
  - says: Choosing the metrics of the summary widget on an iPhone needs iOS 17, and an older iPhone gets a fixed set.
    proof: widget/ios/VeloqWidget/WidgetMetricIntent.swift
  - says: The widget age line turns amber after a day, on Android and on iPhone.
    proof: widget/android/java/SnapshotAge.kt
  - says: The Android widget refreshes in the background on a schedule, and every sync refreshes it.
    proof: modules/veloqrs/android/src/main/java/com/veloq/WidgetDataRefreshWorker.kt
  - says: Signed out or in the demo, a widget shows sample data marked as the demo.
    proof: src/features/home/lib/widgetSnapshot.ts
  - says: The Plan widget picks its days by the phone's date, so it moves on at midnight without the app, and each row opens Plan on that day.
    proof: widget/android/java/PlanWidgetModel.kt#dayUrl
  - says: A note, and an illness or injury mark a source sent, never reach the Plan widget.
    proof: modules/veloqrs/rust/veloqrs/src/widget_snapshot/plan.rs#shown
  - says: A plan change asks for a widget refresh.
    proof: src/features/home/hooks/usePlanWidgetRewrite.ts#scheduleWidgetSnapshot
---

Veloq には 5 種類のホーム画面ウィジェットと、記録の準備ができた状態でアプリを開くいくつかの方法があります。すべて端末の中で完結し、サーバーには何も送られません。

## ウィジェット

- **サマリー**：主要な数値、グラフの対象期間でそれがどう変わったか、そして主要な数値だけのグラフ（2 本の限界線つき）。大きいサイズでは、フォーム、補助の数値、記録ボタンが加わります。下を参照してください。
- **最新のアクティビティ**：直近のアクティビティ、同じルートでの比較、記録があればその情報。
- **インサイト**：上位のインサイトで、種類は選べます。
- **ストレングス**：過去 30 日分の身体図。
- **計画**：今日の予定と、中サイズのウィジェットでは次の 2 日間も。下をご覧ください。

Android ではどのウィジェットもサイズを変えられ、サマリーとインサイトには設定画面があって、補助の数値を最大 4 つまで選べます。サマリーの設定画面では、疲労の線を出すかどうかも選べます。iPhone のウィジェットはホーム画面だけで、ロック画面にはありません。数値やインサイトの種類を選ぶには iOS 17 が必要で、それより古い iPhone では固定のセットが表示されます。

### サマリーに出るもの

どのサイズも、名前、大きな数字ひとつ、その変化を言葉で、そしてグラフ、の順に読めます。

- **小**：主要な数値とその変化（たとえば「30 days」の上に「+6」）、そして主要な数値のグラフ。幅があれば、フォームとそのゾーンが主要な数値の横に並びます。
- **中**：左に主要な数値、その変化、グラフ。右に疲労の数値、ゾーンつきのフォーム、補助の数値。高さが足りないときや文字が大きいときは、最後の数値から先に省かれます。
- **大**：中と同じ内容に、ゾーンの上に 6 週間分のフォームが加わります。高さが 300 dp 以上なら、疲労にも主要な数値の下に専用のグラフが付きます。

変化はグラフに出ている日数をカバーし、キャプションに日数が書かれます。履歴が足りないときは、実際の日数が出ます。

グラフが描くのは主要な数値だけです。疲労の線は初期状態ではオフなので、同じグラフには入りません。オンにするには、アプリのサマリーカード設定の **Show fatigue line** を使うか、Android ならウィジェット自身の設定画面、iPhone なら編集画面の選択肢を使います。すると疲労には名前、数値、限界線つきの専用グラフが付きます。小や中のウィジェットでは、最後の補助の数値の場所を使います。ボックスが小さすぎて両方入らないときは、疲労は数値だけになります。

フィットネスのソースがないときは、ウィジェットは週の時間を先頭に、続いて週のアクティビティと体重を表示し、グラフは描きません。ウィジェットの設定画面の主要な数値の選択には、フィットネス、フォーム、HRV と並んで週も出て、そのどれかに設定したウィジェットはそのまま残ります。

グラフの目盛りはゼロから始まりません。表示した日の最小値から最大値までを丸めた範囲で、幅は 10 ポイントより狭くなりません。限界線は 2 本とも表示され、線の下に塗りつぶしはありません。そのため、安定した 1 か月でも急な変化に見えることがあります。限界線と、言葉で書かれた変化を読んでください。 <!-- figure: LOAD_PLOT_SPAN in home/lib/plotScale.ts -->

ウィジェットは同期のたびに更新されます。Android ではそれに加えて、ネットワークとバッテリーに余裕があるとき 6 時間ごとに更新され、バックグラウンドの Garmin チェックをオンにしていれば、同じ処理の中でそれが先に走ります。iPhone は約 4 時間ごとに再読み込みしますが、いつ行うかは iOS が決めます。更新なしで 1 日を過ぎると、どちらでも経過時間の行がアンバー色になります。サインアウト中やデモでは、ウィジェットはデモと明記したサンプルの数値を表示します。

### 計画が表示するもの

計画は、スクロールなしでホーム画面に置いた、あなたの 1 週間です。小は今日の最初のエントリーと、その日にほかに予定があればその数を表示します。中は今日、明日、あさってを 1 日 1 行で表示します。何もない日はそう表示され、どちらの場合も行の位置は変わりません。

ウィジェットは、これからの 1 週間をスマホに保存し、スマホ自身の日付で今日を選ぶので、Veloq を開かなくても、午前 0 時に切り替わります。行をタップすると、計画がその日で開きます。

レース、セッション、自分で入れた休みは表示されます。メモは表示されず、接続したソースが送った病気やけがの印も表示されません。ホーム画面は誰でもちらっと見られるからです。これからの 1 週間に何も予定がないとき、または Veloq がまだ計画を書き込んでいないときは、ウィジェットが Veloq を開くよう案内します。サインアウトやライブラリの削除で、ウィジェットは空になります。

## 外から記録を始める

次のどれも、スポーツが選ばれた状態で Veloq の記録画面を開きます。開始はあなたがタップします。これは意図的なもので、ポケットの中でのタップが記録を始めないようにするためです。

| | Android | iPhone |
|---|---|---|
| アプリのアイコンを長押し | 最近のスポーツ 3 つ | 最近のスポーツ 3 つ |
| クイック設定のタイル | あり | なし |
| コントロールセンター、ロック画面、アクションボタン | なし | iOS 18 以降 |
| Siri、Spotlight、ショートカット | なし | 「Start an activity on Veloq」、または最近のスポーツ |
| ウィジェットのボタン | サマリー、中サイズ以上 | サマリー、中と大 |

## 記録中のアプリの外

Android の記録中は、時計、距離、平均速度、ルートの軌跡が入った通知が出て、一時停止、ラップ、終了のボタンが付きます。iPhone ではライブアクティビティとダイナミックアイランドに、時計、距離、速度、軌跡が出て、iOS 17 以降では一時停止ボタンもあります。iPad にはライブアクティビティがありません。Veloq が出すそのほかの通知は[通知](../notifications/)にまとめてあります。
