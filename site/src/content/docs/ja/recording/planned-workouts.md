---
title: 予定ワークアウトとルート
description: intervals.icuのカレンダーからワークアウトを始める方法、ステップの進み方、記録しながら保存したルートをたどる方法。
sidebar:
  order: 4
translatedFrom: 23049c78fc949a0acd8c50a158b32f59358ac15b
claims:
  - says: Planned workouts come from the intervals.icu calendar, and the record screen lists today's.
    proof: src/features/recording/components/RecordScreen.tsx
  - says: The plan is copied when the recording starts, and later changes to the calendar do not alter it.
    proof: src/features/recording/hooks/useInitRecordingEffect.ts
  - says: A timed step runs on the moving clock, a distance step on distance, and a step with neither waits for the athlete.
    proof: src/features/recording/lib/planFollow.ts
  - says: A target is shown in the plan's own units, with the figure worked out from the athlete's threshold beside it for power and heart rate.
    proof: src/features/recording/lib/planFollow.ts
  - says: The record screen also lists the sessions and races of your own week plan for today and the ones on no day, never a note, time away or a target, and a line already recorded from is not offered again.
    proof: src/features/recording/lib/recordEntry.ts
  - says: A line of a running, riding or swimming line whose words read as timed or distance steps, such as 4x8min hard, 2min easy, shows those steps in its sheet beside a switch, off for a new line, and a recording started from the line follows them only once the switch is on.
    proof: src/features/fitness/screens/PlanLineSheet.tsx
  - says: A target typed in a line's steps, such as 95-100% on a cycling workout, becomes the step's target, converted by the threshold stored for the sport, and with none stored the percentage stands alone.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/plan_steps.rs
  - says: An activity saved from a line is joined to it, and with Keep my plan in step off the line is never sent, and only a calendar workout's number goes with the upload.
    proof: src/features/recording/lib/saveReviewedRecording.ts
  - says: A line holding a strength workout keeps its own copy, taken when the workout was put on it, and starts from that copy, so a later change to the saved workout never alters a line already planned.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/plan_workouts.rs
  - says: A planned strength line such as a lift with sets, reps and weight is read into an exercise, and a line that cannot be read becomes a note.
    proof: modules/veloqrs/rust/veloqrs/src/strength/plan_line.rs
  - says: The plan entry chosen in a strength review is kept with the session, and a session saved by itself answers that entry.
    proof: modules/veloqrs/rust/veloqrs/src/strength/recording.rs
  - says: An open session or race of today or a past day can be given an activity afterwards, from its day, and the choice can be changed or removed with one Undo.
    proof: src/features/fitness/lib/weekPlanSheet.ts
  - says: A saved recording keeps when each followed step began and ended, in the saved activity's time, moved with the review's trim as laps are, and a step the trim took whole is dropped.
    proof: src/features/recording/lib/savedLaps.ts#rebaseSteps
  - says: A step log too long to keep loses its words first, and one too long even then is not kept, while the activity is saved.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/plan_step_logs.rs#bounded_body
  - says: An activity's page shows the plan entry it answers under its labels, and its menu adds it to an entry, changes its entry, adds a new entry from it, or says it is in no plan.
    proof: src/features/fitness/lib/activityPlan.ts
  - says: Routes offered to follow are the athlete's own saved routes for the sport that start near the phone.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/nearby_routes.rs
  - says: A section cannot be followed, only a route.
    proof: src/features/recording/hooks/useNearbyRouteOverlay.ts
---

トレーニングをintervals.icuで計画しているなら、Veloqはその計画をそのまま開始できます。カレンダーのないライブラリ(ファイルのみ、Garmin、ヘルスライブラリ)には、提案できる予定ワークアウトがありませんが、自分のプランは使えます。書き方は[トレーニングを計画する](../../fitness/planning/)にあります。

## 計画から始める

**{{label recording.startActivity}}**を開くと、今日の予定ワークアウトが並んでいます。ひとつの横にある**{{label recording.startWithPlan}}**をタップすると、計画が付きます。記録はそのワークアウトの競技で始まりますが、同じファミリー(サイクリングかランニング)の別の競技を、その画面で選んだ場合は別です。たとえば予定のライドに**{{label activityTypes.VirtualRide}}**を選べば、計画は屋内でも保たれ、予定のランに**{{label activityTypes.Treadmill}}**を選んでも同じです。それ以外の選択や選択なしの場合は、ワークアウトの競技のままで、初期値にすぎない競技が計画を変えることはありません。

{{walk feed-record}}

Veloqは、開始したときに計画をコピーします。途中でintervals.icuのワークアウトを変えても、記録は始めたときのコピーのまま進みます。終わったアクティビティは、アップロードされるときにカレンダーのイベントと対になります。

## 週間プランの行から始める

新しいラン、ライド、スイムの行は、保存する前に**{{label weekPlan.buildSteps}}**からステップを取り込めます。保存済みのワークアウトのステップを変えると、Veloqはそのコピーを持つこれからの予定を、それぞれスイッチ付きで一覧にします。変更を反映させたいものをオンにして、適用を押します。元に戻すを一度押せば、すべて元どおりになります。その後に自分で編集したコピーと、すでに過ぎた日は一覧に出ません。

今日の自分の週間プランにあるセッションとレース、日付のないものは、カレンダーのワークアウトの下に、同じ**{{label recording.startWithPlan}}**つきで並びます。メモ、休み、目標は読むためのもので、始めるものではないので、並びません。筋トレのワークアウトを載せた行は、そのワークアウトを行に載せたときに取った自分のコピーから始まるので、あとで保存したワークアウトを変えたり削除したりしても、すでに計画した行には触れません。コピーしたセッションは、そのセットから始まり、それ以外の行は、その競技の、または上と同じようにファミリー内で選んだ競技の、ふつうの記録として始まります。保存すると、アクティビティはその行と結びつき、すでに記録した行は、もう提案されません。記録を破棄すれば、行は元のままです。**{{label planReminder.pageTitle}}** ページで **{{label planExchange.switch}}** をオンにしない限り、行は Veloq の中にとどまります。オンにすると、行は日付、競技、文章、時間、距離、ステップ、メモとともに送られ、対になる情報も送れます。オフのあいだは、以前と同じく、カレンダーのワークアウトの番号だけがアップロードとともに送られます。[計画のやりとり](../../sources/exchanging-plans/)をご覧ください。

## 記録が応えるエントリーを選ぶ

記録の振り返りには、記録がエントリーから始まったとき、またはこの週に未完了のものがあるとき、**{{label recording.plan.row}}** の行が出ます。そこにはエントリーか **{{label recording.plan.choose}}** が表示されます。タップすると、その週の別の未完了のエントリー（自分のものでもカレンダーのものでも）か、**{{label recording.plan.none}}** を選べます。確認を求められることも、保存が止められることもありません。選択はネットワークなしで、すぐに Veloq の中に保存されるので、エントリーはその場で完了と読めます。カレンダーのワークアウトの番号がアップロードとともに intervals.icu に送られるのは、応えるエントリーが、始めたワークアウトそのものであるときだけです。ほかの選択や、なしを選んだときは、番号は送られません。エントリーから始めて「なし」にすると、アクティビティはどの計画にも入らず、カレンダー側の対応づけで戻ってくることもありません。

### 行の中のステップ

行の文章が、その競技のステップとして読み取れるとき(たとえば`4x8min hard, 2min easy`)、シートには、文章の下にステップが時間や距離つきで並び、その横に**Follow these steps**があります。新しい行では、このスイッチはオフです。オンにすると、その行から始めた記録は、カレンダーのワークアウトと同じようにそのステップを進みます。ステップとして読み取れない文章の行、保存した筋トレのワークアウト、読み取りに対応しない競技の行は、文章のままで、一覧もスイッチも表示されません。読み方が変わるように文章を変えると、オンにしていたものはオフに戻ります。

文章の中の目標は、そのステップの目標になります。たとえばサイクリングのワークアウトで`4x8min @ 95-100%, 2min easy`と書くと、FTPの95〜100%で8分のステップを4回たどり、記録にはステップのバーが表示されます。Veloqが読み取るのは`% FTP`、ワット、パワーゾーン、`% LTHR`、`% max HR`、bpm、心拍ゾーン、そして`4:30/km`のようなペースです。何の値かを書いていないパーセントやゾーンはパワーとして読み、サイクリングのワークアウトの場合だけです。パーセントは、その競技に保存されたしきい値からワットやbpmに換算されます。保存されたしきい値がなければ、パーセントのまま表示されます。目標を2つ含む文章や、Veloqが割り当てられない目標は、文章のまま残ります。 <!-- figure: an example of a line's words, not a stored figure -->

## あとからエントリーにアクティビティを渡す

計画の画面でエントリーの日を開きます。今日か過去の日で、アクティビティのないセッションやレースには **{{label weekPlan.chooseActivity}}** が出ます。タップして一覧から選びます。エントリー自身の日のアクティビティが先に並び、次に近い日のものが続き、矢印で一覧が 1 週間ずつ動きます。何も自動では選ばれません。行を 1 回タップすると、アクティビティがエントリーに渡され、一覧が閉じます。

別のエントリーにすでに入っているアクティビティは、その行にそう出ます。選ぶと移動し、通知に元のエントリーの名前が出ます。エントリーにアクティビティが入ると、そのメニューに **{{label weekPlan.changeActivity}}**、**{{label weekPlan.addAnotherActivity}}**、**{{label weekPlan.removeActivity}}** が出て、どれも 1 回の変更で、元に戻す操作が 1 回できます。intervals.icu が対にしたアクティビティを外すと、どの計画にも入らなくなるので、次の同期で戻ってくることはありません。intervals.icu が作った対は **{{label weekPlan.pairedOnSource}}** と表示されます。自分のエントリーでも、カレンダーから受け取ったワークアウトやレースでも同じように使え、intervals.icu には何も送られません。別の日のアクティビティは、その日のままです。エントリーだけが完了と表示されます。

## アクティビティからエントリーを選ぶ

計画のエントリーに応えるアクティビティには、ラベルの下に **{{label weekPlan.planRow}}** の行が出て、エントリーの名前と日が表示されます。タップすると、その日が開きます。エントリーがなければ、ページには何も描かれず、何も提案されません。

アクティビティのメニューには **{{label weekPlan.addToPlan}}** があり、エントリーがあるときは **{{label weekPlan.changePlanEntry}}** になります。一覧にはその週のエントリーが、アクティビティ自身の日を先頭にして並び、矢印で 1 週間ずつ動きます。すでにアクティビティのあるエントリーはそう表示され、このアクティビティはその隣に加わります。いちばん下の **{{label weekPlan.newFromActivity}}** は、アクティビティの日、競技、名前を引き継ぎ、予定の時間と距離は空のままにします。**{{label weekPlan.notInPlan}}** は、アクティビティにエントリーがあるときだけ出ます。どの選択も 1 回の変更で、元に戻す操作が 1 回できます。

## ステップの進み方

- 時間のステップは、移動時間の時計でカウントダウンするので、一時停止しても時間は減りません。
- 距離で設定したステップは、その距離を走り終えると終わります。
- どちらでもないステップは、**{{label recording.workoutNext}}**をタップするまで待ちます。ガイドにはステップの横に**{{label recording.workoutPressNext}}**と出て、カウントダウンは出ません。
- ランプは、そこまでに達した目標を表示します。100 から 200 W へのランプの途中なら、ガイドは 150 W と読めます。
- 目標は計画に書かれたとおりに表示され、パワーと心拍数には、しきい値から計算した実際の数値が横に並びます。たとえば`75% FTP (180 W)`です。ペースの目標は、書かれたままです。

保存すると、Veloq は各ステップがいつ始まりいつ終わったかをアクティビティとともに保存し、そのグラフのタブの **{{label activityDetail.planSteps.title}}** に表示されます。[アクティビティの中身](../../activities-and-the-map/inside-an-activity/)をご覧ください。振り返りでのトリムは、ラップと同じようにステップも動かし、トリムで丸ごと外れたステップはなくなります。たどり着かなかったステップは、一覧に **{{label activityDetail.planSteps.notReached}}** として残ります。とても長い計画は、ステップを文章なしで保存し、それでも長すぎるときは何も保存しません。どちらの場合でも、アクティビティは保存されます。

ステップの切り替えは、記録画面に表示されます。ロック画面には、現在のステップ、その目標、残りの時間か距離が、`Step 3 of 8 · 250–270 W · 2:40 left` のように出ます。Android では通知に、iPhone では Live Activity に出ます。時間でも距離でもないステップは、あなたを待っていると書かれます。ステップの切り替えは音声では伝えません。終わるステップごとに、その境目でラップを区切るので、ラップは計画と合います。スマホが切り替えのたびに 1 回振動するのは、計画のページで Vibrate at each step をオンにしたときだけで、オンにするまではオフです。

## ステップをワークアウトファイルとして共有する

週間プランの保存した行がステップとして読み取れるとき、それを開くと、**{{label weekPlan.shareFit}}** がステップを FIT のワークアウトファイルとして送ります。ワークアウトファイルを読めるアプリや機器で開けます。しきい値に対するパーセントは、保存されたしきい値からワットや毎分の拍数に換算されます。ファイルに入れられない目標は外され、どのステップが何を失ったかは、ボタンの上のシートに書かれます。ランプは範囲として残り、ゾーンの範囲は最初のゾーンになり、しきい値が保存されていないパーセントは外れ、欄を超えたメモは切られます。ファイルは保存された行から作られるので、共有する前に行を編集して保存してください。

## 予定の筋トレセッション

予定の筋トレのワークアウトは、1行ずつ読み取られます。`Squat 3x10 40 kg rest 90s`のような行は、10回を3セット、40キログラム、休憩90秒のエクササイズになります。`3x8-12`のような範囲は、小さいほうの数が計画されます。Veloqが読めない行はメモとして残るので、何も失われません。セッションの記録のしかたは、[筋トレ](../strength-workouts/)にあります。

筋トレのセッションの振り返りにも、名前の下に同じ **{{label recording.plan.row}}** の行があります。選択はセッションとともに保存されるので、新しく始めたあとや、長い待ちのあとに自動で保存されるセッションも、そこで選んだエントリーに応えます。

## 保存したルートをたどる

記録画面で、地図上のルートの線をタップするか、**{{label recording.routeOverlay.title}}**を選びます。Veloqは、その競技で、近くから始まるあなたの保存したルートを提案し、そのあとに**{{label recording.routeOverlay.allRoutes}}**が出ます。選ぶまで、何もたどられません。セクションはたどれません。

たどっている間、画面には残りの距離が表示されます。次の曲がり角は前もって表示され、ルートを外れると、その場で表示され、Androidでは1回振動します。曲がり角の案内は、画面に出たままです。オン、オフ、復帰の決まりは、[ルートをたどる](../../routes-and-sections/following-a-route/)にあります。
