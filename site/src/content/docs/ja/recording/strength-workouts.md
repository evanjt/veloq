---
title: 筋トレのワークアウト
description: リフティングをセットごとに記録し、セット間で休み、バーとプレートを登録し、ワークアウトを取り込んだり書き出したりします。
sidebar:
  order: 5
translatedFrom: 26e09099d3ade8e689e444a455d9cb5bea5493c7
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
  - says: A lift the watch pauses shows how far in it paused and your sets, can be finished at the pause or resumed on the phone, and offers to finish once the watch has gone quiet.
    proof: src/features/recording/components/StrengthWatchPaused.tsx
  - says: The watch sheet names the watch, says when it was last heard and whether the plan is on it, and offers the fix, such as sending the plan again, when something is wrong.
    proof: src/features/recording/components/StrengthWatchSheet.tsx
  - says: A strength entry of today's plan, or one on any day of this week, that holds sets and is not yet answered heads the watch's start list, and a lift begun from it uses the entry's own sets and answers the entry when finished.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/strength/watch_link.rs
  - says: A stopped workout left on its review is saved when the watch starts the next one, and one with no set ticked is put aside instead.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/strength/live.rs#start_live_strength_session_with
  - says: A stopped workout saves itself a while after its stop, or once the watch's copy is stored, and one left running is stopped at the last thing done and saved later, never while its review is on screen.
    proof: modules/veloqrs/rust/veloqrs/src/strength/recording.rs#settle_due_lift
  - says: A stopped workout's review offers Start another workout, which saves the stopped one, and a lift that ended with no set ticked waits on the start screen for a day to be logged by hand or discarded.
    proof: modules/veloqrs/rust/veloqrs/src/objects/strength_live.rs#start_data
  - says: A watch press lands on the set it was made for after sets are added or removed on the phone, and of one set changed on both, the later change to its reps or weight stands.
    proof: modules/veloqrs/rust/veloqrs/src/strength/watch_link/apply.rs#take_press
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
  - says: When the watch's file holds finished sets after every set the phone has, the lift's page asks once whether to keep the phone's sets or add the watch's with blank reps, and the answer is kept.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/lift_pairing.rs#watch_question_of
---

筋トレのセッションは、時計と地図ではなく、セットごとに記録します。Veloq はセットごとの重量、回数、休憩を保存し、センサーがペアリングされていれば心拍も保存します。

## 始める

**{{label recording.startActivity}}** を開き、ウェイトトレーニングを選んで開始します。開始画面には次の項目があります。

- **{{label strength.recorder.startEmpty}}**。
- **{{label strength.build.title}}**。ワークアウトを始めずに保存します。下をご覧ください。
- **{{label recording.startWithPlan}}**。今日のカレンダーに筋トレのワークアウトがあるときに出ます。
- **{{label strength.recorder.logPast}}**。ライブで記録しなかったセッションのためのフォームです。
- **{{label strength.recorder.import}}**。ワークアウトのファイルを取り込みます。
- 最近のワークアウトの一覧。もう一度始められます。同じ種目のセッションは1件にまとめて数えます。
- **{{label strength.recorder.savedWorkouts}}** と、復元できる **{{label strength.recorder.removedWorkouts}}**。保存したワークアウトは、スマホから開始したり共有したりできます。名前の変更や削除は、スマホではなく、連携したブラウザで行います。

{{gallery strength-start history}}

## ワークアウトを作る

**{{label strength.build.title}}** には、種目が順番に並びます。各種目にはセットがあり、セットをタップすると、キーパッドで回数または時間、重量、ウォームアップを設定できます。**{{label strength.recorder.addExercise}}** で種目の選択画面が開きます。2 つのボタンで種目を上下に動かせ、**{{label strength.recorder.groupWithNext}}** で次の種目とのグループにできます。種目の、またはそのグループのあとの休憩には、専用のステッパーがあります。ドラッグは不要です。

作ったセットはすべて計画のセットです。やるまでは、何も完了していません。保存するワークアウトには名前が必要で、**{{label strength.recorder.savedWorkouts}}** に並びます。

同じページは、ウェイトトレーニングの日の計画エントリーからも開きます。**{{label weekPlan.buildWorkout}}** はエントリー専用のコピーを作り、**{{label strength.build.saveForReuse}}** はそれを保存したワークアウトとしても残します。保存したワークアウトをあとで変えても、それから作ったエントリーは変わりません。エントリーの時間は、入力しない限り空のままです。Veloq はセットから時間を割り出さないからです。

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

Android では、Veloq のデータフィールドを動かしている Garmin ウォッチが、ワークアウトに合わせて動きます。ワークアウトの開始時と、スマホで変更するたびに、プランがウォッチに届き、ウォッチでラップを押すと、スマホ側でもセットにチェックが付きます。ヘッダーの小さなウォッチの印で、ウォッチが接続中か、プランの到着待ちか、応答しなくなったかが分かります。**{{label strength.watch.undo}}** は、ウォッチからの直前の操作を取り消し、ウォッチも一緒に戻します。ウォッチがなければ、何も変わりません。ウォッチから遅れて届いたセットも数えられます。スマホで停止や終了をしたあとでも、ワークアウトに入ります。ここで破棄したワークアウトは、ウォッチから続きが届く場合に備えて、{{fact recording.watchKeepDays}}日間は見えない場所に残ります。操作はそれぞれ、対象のセットを見つけます。そのあいだにスマホでセットを足したり外したりしていても同じです。同じセットの回数や重量を両方で変えたときは、あとの変更が優先されます。

ヘッダーには、時計と完了したセット数があります。心拍が入ってくるときは、直近数分の波形の横に、最新の値も出ます。

{{gallery strength-live-header heart-rate}}

ウォッチの印をタップすると、**{{label strength.watch.sheet.title}}** が開きます。ウォッチの名前、Veloq が最後にウォッチから受け取ってからの時間、プランがウォッチにあるのかまだ届く途中なのかが出ます。何か問題があるときは、プランをもう一度送るなど、対処のボタンが出ます。いちばん下の行から、Garmin ウォッチのページが開きます。

{{gallery strength-watch-sheet plan-on-watch}}

{{gallery strength-watch-sheet plan-on-its-way}}

ウォッチでリフトを一時停止すると、スマホも追従します。画面は **{{label strength.recorder.pausedOnWatch}}** に切り替わり、リフトのどこまで進んで止まったかと、そのときのセットが出ます。**{{label strength.recorder.resumePaused}}** は、リフトをスマホに戻します。**{{label strength.recorder.finishPaused}}** は振り返りへ進み、リフトを一時停止の時点で終えます。そのあとウォッチが静かになったら、Veloq は一時停止した時刻でリフトを終えることを提案します。

{{gallery strength-watch-paused paused}}

{{gallery strength-watch-paused offer}}

今日、または今週のどこかの日の筋トレのセッションを計画していますか。リフトが動いていなければ、それは空のリフトのすぐ後ろ、ウォッチの開始リストの先頭に、Today か Any day の印つきで並びます。そこから始めると、リフトはエントリー自身のセットで動き、終えたときにそのエントリーに応えます。リフトを破棄しても、エントリーは未完了のままです。文章だけのエントリーにはセットがないので、一覧に出ません。リストが送られたあとで応えた、または削除したエントリーでは何も始まらず、ウォッチにはリストがもう一度届きます。

前のワークアウトが振り返りにあるうちに、ウォッチで次のワークアウトを始めましたか。大丈夫です。Veloq は、停止したワークアウトを、チェックしたすべてのセットとともにいつもの名前で保存し、新しいほうが続きます。1 つもチェックしていない停止したワークアウトは、保存されず、脇に置かれます。

リンクについてのことはすべて 1 つのページにあります。**{{label remoteLink.title}}**、その中の **{{label remoteLink.groupWatches}}** の下の **{{label garminWatch.title}}** です。上のカードにはウォッチの名前と、リンクの状態（接続中、プランが届く途中、プランがウォッチにある、届かない）が出て、必要なときは **{{label garminWatch.action.sendPlanAgain}}** のように次の手順が出ます。**{{label garminWatch.sections.title}}** には、ウォッチが持っているものと、送ったけれどまだ確認できていないものが並びます。**{{label garminWatch.syncNow}}** は、ウォッチにないセクションを送り、ウォッチが何を持っているかを尋ねます。**{{label garminWatch.helpTitle}}** には、セットアップの手順、リフト画面のインストール状態、テストボタン、リンクの最近のやりとりがたたまれています。

Veloq の画面は、スポーツごとに 1 回、ウォッチに追加します。手順は [Garmin ウォッチ](../garmin-watch/)にあります。

スマホをロックしたままウォッチの操作を受け取り続けるには、Android で Veloq に付近のデバイスの権限が必要です。許可しなくても、Veloq が画面に出ているあいだはウォッチが追従します。

休憩は、オンにするまでオフです。**{{label recording.settings}}** で初期値を選ぶか、種目ごとに設定します。休憩が終わると、次のセットを知らせる通知が届くので、Android でも iPhone でも画面から離れていられます。Android では、Veloq が正確なアラームを求めないため、通知が遅れて届くことがあります。

保存を忘れても大丈夫です。停止したワークアウトは、{{fact recording.forgottenHours}}時間後、またはウォッチ自身のコピーが届いた時点で、自動で保存されます。何もチェックしないまま {{fact recording.forgottenHours}} 時間動いたままのものは、最後にしたことの時点で停止され、そこからさらに {{fact recording.assumedSaveHours}} 時間後に自動で保存されます。振り返りが画面に出ているあいだは、何も自動では保存されません。そこで入力した名前がそのまま名前になり、そこで選んだ計画エントリーがそのまま応えるエントリーになります。アプリが閉じているときは、次に開いたときにすべてが行われます。変更はそのつど保存されるので、アプリを閉じても何も失われません。

## バーとプレート

**{{label recording.settings}}** の中の **{{label strength.equipment.title}}** 画面で、持っているバー、プレート、固定重量のダンベルやケトルベルを登録します。

{{walk recording-equipment}}

登録しておくと、フォーカス表示で左右それぞれに付けるプレートが分かります。使うプレートの枚数がいちばん少なくなるようにし、同じ枚数なら重いものを先にします。作れない重量は、すぐ下とすぐ上の重量を示して知らせます。バーベルの種目では、EZバーより先にバーベルが候補に出ます。**{{label strength.equipment.share}}** と **{{label strength.equipment.import}}** で、スマホ間で設定を移せます。

## ウォッチで記録する

1つのリフトを、このスマホとウォッチで同時に記録できます。スマホの記録は、ここで行ったセッションで、セット、回数、休憩が入っています。ウォッチの記録はウォッチ自身のファイルで、ウォッチが測った値が入っており、つないでいるどれかのソースから Veloq に届きます。

2つが、短いほうの半分以上の時間にわたって同時に動いていた場合、Veloq は[どの値が採用されるか](../../sources/advanced/which-figure-wins/)で説明している通りに、1つのワークアウトにまとめます。そうならなかったときは、自分でペアにします。このスマホでリフトを開き、**{{label strength.pairWithWatch}}** を選んで、その日の記録を選びます。すると1つのワークアウトで、ウォッチのセットがスマホのセットに置き換わり、スマホのファイルはウォッチのファイルのそばに残ります。

リフトの **{{label activity.places.title}}** の一覧にある **{{label strength.unpair}}** を選ぶと、両方が元の状態に戻ります。スマホのリフトは自分のファイルから保存し直され、ウォッチのセットも戻ってきます。

手動で作ったペアは、あとの同期でもペアのままで、解除した状態も解除のままです。Veloq が、解除した記録を自分でペアにし直すことはありません。

ウォッチが追ったリフトは、ウォッチのコピーが intervals.icu 経由で届くまで、スマホのファイルの送信を待ちます。コピーが届けば、スマホのリフトについて追加で送るものはありません。届かないまま1日が過ぎると、Veloq は intervals.icu のその日を一度だけ確認します。同じセッションのリフトがあればそれを残し、何も送りません。なければ、スマホのリフトはペアにしたワークアウトとして送られ、次にウォッチのコピーが届くまでの以降のリフトも同様です。待っている間、リフトの **{{label activity.places.title}}** 一覧には「ウォッチのコピーを待っています」と表示されます。**今すぐアップロード** を押すと待たずに送ります。ウォッチが追っていないリフトはすぐに送られます。

ウォッチには、スマホが聞き逃したセット、たとえば最後の操作のあとに行ったセットが残っていることがあります。ウォッチのファイルに、スマホのどのセットよりもあとに終えたセットがあるときは、リフトのページが 1 度だけ尋ねます。**{{label strength.watchQuestion.keep}}** か **{{label strength.watchQuestion.add}}** です。追加すると、各セットが時間つきで入り、回数は空欄になるので、あとで入力してください。答えはそのファイルについて保存されるので、ペアを解除してもう一度ペアにしても、Veloq はもう尋ねません。

## 終了する

終了すると、所要時間、セット数、総ボリューム、あれば平均心拍が表示されます。セッションに名前を付けてください。

停止したワークアウトにまだ戻りたくないときは、振り返りの **{{label strength.recorder.startAnother}}** で開始画面に移ります。そこから始めると、停止したほうが先に保存されます。別のワークアウトが動き出したあとは、古いほうに戻ることは、理由の一行とともに断られます。

1 つもセットをチェックしないまま終わったワークアウトは、保存されません。その日は、開始画面に始まった時刻つきの 1 行として待っていて、**{{label strength.recorder.untickedLog}}** を押すと、長さが入った状態のフォームが開き、**{{label strength.recorder.untickedDiscard}}** で削除できます。そのあとは消えます。心拍があるもの、またはチェックしたウォームアップがあるものは、記録に残り、あなたが頼まない限り削除されません。

ウォームアップのセットは、保存されるファイルとサマリーに含まれません。記録の設定で **筋トレのサマリー** をオンにしておくと、種目ごとに1行が、intervals.icu のアクティビティの説明に書き込まれ、そのあとにあなた自身のメモが続きます。

セッションは、ほかの記録と同じルールでアップロードされます。[最初のアクティビティ](../your-first-activity/)を見てください。そのほかの、プレートや上限の数字については、[休憩とプレート](../advanced/rest-and-plates/)にあります。
