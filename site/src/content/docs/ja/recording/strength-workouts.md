---
title: 筋トレのワークアウト
description: リフティングをセットごとに記録し、セット間で休み、バーとプレートを登録し、ワークアウトを取り込んだり書き出したりします。
sidebar:
  order: 5
translatedFrom: 099bd9ace69dfd4ab3f051a6d2d3a36eae8e8f76
claims:
  - says: Weight Training opens the strength recorder, which starts empty, from a plan, from a previous session or from a saved workout.
    proof: src/features/recording/components/StrengthStart.tsx
  - says: A workout can be saved and started again, and the phone cannot rename or delete a saved workout.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/strength/saved.rs
  - says: Lifts grouped as a superset or circuit alternate set by set, and rest waits for the end of the round.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/strength/live.rs
  - says: An exercise that is added brings the sets from the last session that had it.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/strength/live.rs
  - says: Rest is off until it is set, and has presets to choose from.
    proof: src/features/recording/lib/strengthRest.ts
  - says: A live workout is kept in the database as it changes, so it survives a restart, and only one is live at a time.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/strength/live.rs
  - says: Warm-up sets are left out of the saved file and the summary.
    proof: modules/veloqrs/rust/veloqrs/src/strength/summary.rs
  - says: The equipment screen lists bars, plates and fixed weights, and the focus view draws the plates for each side.
    proof: modules/veloqrs/rust/veloqrs/src/strength/loading.rs
  - says: Plates are chosen by the fewest plates, then the heaviest first, and when a weight cannot be made the nearest two are named.
    proof: modules/veloqrs/rust/veloqrs/src/strength/loading.rs
  - says: On Android a Garmin watch running Veloq's data field follows the live workout, its presses move the workout on the phone, and the last one can be undone.
    proof: src/features/recording/lib/strengthWatch.ts
  - says: A workout is finished with a name, and one line per exercise can be written into the activity's description.
    proof: modules/veloqrs/rust/veloqrs/src/strength/summary.rs
  - says: On a lift this phone recorded, the page lists the recordings of that day from elsewhere to pair with.
    proof: src/features/activity/components/LiftPairingControl.tsx#LiftPairingControl
  - says: A paired lift's Where it is list says its sources are linked as one activity and unpairs it, or says why it cannot be unpaired.
    proof: src/features/activity/components/ActivityPlaces.tsx#ActivityPlacesList
  - says: Pairing puts the phone's session, sets and sources onto the watch's recording, keeps the phone's file beside the watch's, and the phone's own row goes.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/lift_pairing.rs#pair_lift
  - says: The watch's sets are set aside when the phone's sets replace them, so parting gives them back.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/lift_pairing.rs#set_aside_partner_sets
  - says: Unpairing stores the phone's side again from its own file, and the row keeps the rest.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/lift_pairing.rs#part_lift
  - says: A pair made or parted by hand is kept through later syncs, and a recording parted from its pair is not paired again by Veloq.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/lift_pairing.rs#holds_parted
  - says: When intervals.icu already holds the watch's copy, the phone's lift upload is closed as landed and nothing is sent; otherwise it is owed under the paired workout.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/ride_uploads.rs#settle_on_join
---

筋トレのセッションは、時計と地図ではなく、セットごとに記録します。Veloq はセットごとの重量、回数、休憩を保存し、センサーがペアリングされていれば心拍も保存します。

## 始める

**{{label recording.startActivity}}** を開き、ウェイトトレーニングを選んで開始します。開始画面には次の項目があります。

- **{{label strength.recorder.startEmpty}}**。
- **{{label recording.startWithPlan}}**。今日のカレンダーに筋トレのワークアウトがあるときに出ます。
- **{{label strength.recorder.logPast}}**。ライブで記録しなかったセッションのためのフォームです。
- **{{label strength.recorder.import}}**。ワークアウトのファイルを取り込みます。
- 最近のワークアウトの一覧。もう一度始められます。同じ種目のセッションは1件にまとめて数えます。
- **{{label strength.recorder.savedWorkouts}}** と、復元できる **{{label strength.recorder.removedWorkouts}}**。保存したワークアウトは、スマホから開始したり共有したりできます。名前の変更や削除は、スマホではなく、連携したブラウザで行います。

{{gallery strength-start history}}

## ワークアウト中

種目ごとに、セットの行があります。重量、回数、チェックです。数字をタップして入力し、セットが終わったらチェックをタップします。セットを変更すると、同じ値だった下のセットにも反映されます。セットのメニューでは、ウォームアップ、左右どちらかの側として印を付けたり、先にそのセットを行ったりできます。種目のメニューでは、休憩の設定、削除、上または下の種目とのグループ化ができます。

2つの種目をグループにしたものは **{{label strength.recorder.superset}}**、3つ以上は **{{label strength.recorder.circuit}}** です。セットごとに交互に行い、休憩は1周が終わるまで待ちます。

追加した種目には、その種目を最後に行ったセッションのセットが、どれだけ前かという表示付きで入るので、前回の内容からスタートできます。初めての種目は、空のセットが1つから始まります。

{{gallery strength-live-workout mid-set}}

下のバーには、今のセットが表示されます。休憩中はカウントダウンになり、時間を延ばしたり縮めたりするボタンと、次のセットを始めるボタンがあります。

セットを終えると、そのシートに行った回数が表示され、確定ボタンが{{fact recording.setConfirmSeconds}}秒からカウントダウンします。何もしなければ、カウントダウンが0になった時点で回数が確定します。シートをタップするとカウントダウンが止まり、セットはあなたの確定を待ちます。

{{gallery strength-live-workout resting}}

**{{label strength.focus.open}}** は、1セットだけを大きな文字で表示し、休憩のカウントダウンと鍛えている筋肉も示します。右下の縮小ボタンか戻るで、同じセットのままワークアウト全体の表示に戻ります。

{{gallery strength-focus set}}

{{gallery strength-focus rest}}

Android では、Veloq のデータフィールドを動かしている Garmin ウォッチが、ワークアウトに合わせて動きます。ワークアウトの開始時と、スマホで変更するたびに、プランがウォッチに届き、ウォッチでラップを押すと、スマホ側でもセットにチェックが付きます。ヘッダーの小さなウォッチの印で、ウォッチが接続中か、プランの到着待ちか、応答しなくなったかが分かります。**{{label strength.watch.undo}}** は、ウォッチからの直前の操作を取り消し、ウォッチも一緒に戻します。ウォッチがなければ、何も変わりません。ウォッチから遅れて届いたセットも数えられます。スマホで停止や終了をしたあとでも、ワークアウトに入ります。ここで破棄したワークアウトは、ウォッチから続きが届く場合に備えて、{{fact recording.watchKeepDays}}日間は見えない場所に残ります。

スマホをロックしたままウォッチの操作を受け取り続けるには、Android で Veloq に付近のデバイスの権限が必要です。許可しなくても、Veloq が画面に出ているあいだはウォッチが追従します。

休憩は、オンにするまでオフです。**{{label recording.settings}}** で初期値を選ぶか、種目ごとに設定します。休憩が終わると、次のセットを知らせる通知が届くので、Android でも iPhone でも画面から離れていられます。Android では、Veloq が正確なアラームを求めないため、通知が遅れて届くことがあります。

終了を忘れたときは、{{fact recording.forgottenHours}}時間何もチェックされないと、最後に何かした時刻でワークアウトを終了するかを Veloq が尋ねます。変更はそのつど保存されるので、アプリを閉じても何も失われません。

## バーとプレート

**{{label recording.settings}}** の中の **{{label strength.equipment.title}}** 画面で、持っているバー、プレート、固定重量のダンベルやケトルベルを登録します。

{{walk recording-equipment}}

登録しておくと、フォーカス表示で左右それぞれに付けるプレートが分かります。使うプレートの枚数がいちばん少なくなるようにし、同じ枚数なら重いものを先にします。作れない重量は、すぐ下とすぐ上の重量を示して知らせます。バーベルの種目では、EZバーより先にバーベルが候補に出ます。**{{label strength.equipment.share}}** と **{{label strength.equipment.import}}** で、スマホ間で設定を移せます。

## ウォッチで記録する

1つのリフトを、このスマホとウォッチで同時に記録できます。スマホの記録は、ここで行ったセッションで、セット、回数、休憩が入っています。ウォッチの記録はウォッチ自身のファイルで、ウォッチが測った値が入っており、つないでいるどれかのソースから Veloq に届きます。

2つが、短いほうの半分以上の時間にわたって同時に動いていた場合、Veloq は[どの値が採用されるか](../../sources/advanced/which-figure-wins/)で説明している通りに、1つのワークアウトにまとめます。そうならなかったときは、自分でペアにします。このスマホでリフトを開き、**{{label strength.pairWithWatch}}** を選んで、その日の記録を選びます。すると1つのワークアウトで、ウォッチのセットがスマホのセットに置き換わり、スマホのファイルはウォッチのファイルのそばに残ります。

リフトの **{{label activity.places.title}}** の一覧にある **{{label strength.unpair}}** を選ぶと、両方が元の状態に戻ります。スマホのリフトは自分のファイルから保存し直され、ウォッチのセットも戻ってきます。

手動で作ったペアは、あとの同期でもペアのままで、解除した状態も解除のままです。Veloq が、解除した記録を自分でペアにし直すことはありません。

スマホのリフトは、ほかの記録と同じように intervals.icu に送られます。intervals.icu がすでにウォッチのコピーを持っている場合、スマホのリフトについて追加で送るものはありません。そうでなければ、ペアにしたワークアウトとしてリフトが送られます。

## 終了する

終了すると、所要時間、セット数、総ボリューム、あれば平均心拍が表示されます。セッションに名前を付けてください。

ウォームアップのセットは、保存されるファイルとサマリーに含まれません。記録の設定で **筋トレのサマリー** をオンにしておくと、種目ごとに1行が、intervals.icu のアクティビティの説明に書き込まれ、そのあとにあなた自身のメモが続きます。

セッションは、ほかの記録と同じルールでアップロードされます。[最初のアクティビティ](../your-first-activity/)を見てください。そのほかの、プレートや上限の数字については、[休憩とプレート](../advanced/rest-and-plates/)にあります。
