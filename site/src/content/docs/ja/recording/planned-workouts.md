---
title: 予定ワークアウトとルート
description: intervals.icuのカレンダーからワークアウトを始める方法、ステップの進み方、記録しながら保存したルートをたどる方法。
sidebar:
  order: 4
translatedFrom: 9405e822c53bd3f6d4497a7129df274c4fdc4ab1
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
    proof: src/app/sheets/plan-line.tsx
  - says: A target typed in a line's steps, such as 95-100% on a ride, becomes the step's target, converted by the threshold stored for the sport, and with none stored the percentage stands alone.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/plan_steps.rs
  - says: An activity saved from a line is joined to it, and the line's key is never sent with the upload.
    proof: src/features/recording/lib/saveReviewedRecording.ts
  - says: A planned strength line such as a lift with sets, reps and weight is read into an exercise, and a line that cannot be read becomes a note.
    proof: modules/veloqrs/rust/veloqrs/src/strength/plan_line.rs
  - says: Routes offered to follow are the athlete's own saved routes for the sport that start near the phone.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/nearby_routes.rs
  - says: A section cannot be followed, only a route.
    proof: src/features/recording/hooks/useNearbyRouteOverlay.ts
---

トレーニングをintervals.icuで計画しているなら、Veloqはその計画をそのまま開始できます。カレンダーのないライブラリ(ファイルのみ、Garmin、ヘルスライブラリ)には、提案できる予定ワークアウトがありません。

## 計画から始める

**{{label recording.startActivity}}**を開くと、今日の予定ワークアウトが並んでいます。ひとつの横にある**{{label recording.startWithPlan}}**をタップすると、計画が付きます。記録はそのワークアウトの競技で始まりますが、同じファミリー(サイクリングかランニング)の別の競技を、その画面で選んだ場合は別です。たとえば予定のライドに**{{label activityTypes.VirtualRide}}**を選べば、計画は屋内でも保たれ、予定のランに**{{label activityTypes.Treadmill}}**を選んでも同じです。それ以外の選択や選択なしの場合は、ワークアウトの競技のままで、初期値にすぎない競技が計画を変えることはありません。

{{walk feed-record}}

Veloqは、開始したときに計画をコピーします。途中でintervals.icuのワークアウトを変えても、記録は始めたときのコピーのまま進みます。終わったアクティビティは、アップロードされるときにカレンダーのイベントと対になります。

## 週間プランの行から始める

今日の自分の週間プランにあるセッションとレース、日付のないものは、カレンダーのワークアウトの下に、同じ**{{label recording.startWithPlan}}**つきで並びます。メモ、休み、目標は読むためのもので、始めるものではないので、並びません。保存した筋トレのワークアウトやコピーしたセッションは、そのセットから始まり、それ以外の行は、その競技の、または上と同じようにファミリー内で選んだ競技の、ふつうの記録として始まります。保存すると、アクティビティはその行と結びつき、すでに記録した行は、もう提案されません。記録を破棄すれば、行は元のままです。行がintervals.icuに送られることはありません。アップロードと対になるのは、カレンダーのワークアウトだけです。

### 行の中のステップ

行の文章が、その競技のステップとして読み取れるとき(たとえば`4x8min hard, 2min easy`)、シートには、文章の下にステップが時間や距離つきで並び、その横に**Follow these steps**があります。新しい行では、このスイッチはオフです。オンにすると、その行から始めた記録は、カレンダーのワークアウトと同じようにそのステップを進みます。ステップとして読み取れない文章の行、保存した筋トレのワークアウト、読み取りに対応しない競技の行は、文章のままで、一覧もスイッチも表示されません。読み方が変わるように文章を変えると、オンにしていたものはオフに戻ります。

文章の中の目標は、そのステップの目標になります。たとえばライドで`4x8min @ 95-100%, 2min easy`と書くと、FTPの95〜100 %で8分のステップを4回たどり、記録にはステップのバーが表示されます。Veloqが読み取るのは`% FTP`、ワット、パワーゾーン、`% LTHR`、`% 最大心拍数`、bpm、心拍ゾーン、そして`4:30/km`のようなペースです。何の値かを書いていないパーセントやゾーンはパワーとして読み、ライドの場合だけです。パーセントは、その競技に保存されたしきい値からワットやbpmに換算されます。保存されたしきい値がなければ、パーセントのまま表示されます。目標を2つ含む文章や、Veloqが割り当てられない目標は、文章のまま残ります。

## ステップの進み方

- 時間のステップは、移動時間の時計でカウントダウンするので、一時停止しても時間は減りません。
- 距離で設定したステップは、その距離を走り終えると終わります。
- どちらでもないステップは、**Next step**をタップするまで待ちます。
- 目標は計画に書かれたとおりに表示され、パワーと心拍数には、しきい値から計算した実際の数値が横に並びます。たとえば`75% FTP (180 W)`です。ペースの目標は、書かれたままです。

ステップの切り替えは、記録画面に表示されます。音声や振動、ロック画面での表示はなく、ラップも区切りません。

## 予定の筋トレセッション

予定の筋トレのワークアウトは、1行ずつ読み取られます。`Squat 3x10 40 kg rest 90s`のような行は、10回を3セット、40キログラム、休憩90秒のエクササイズになります。`3x8-12`のような範囲は、小さいほうの数が計画されます。Veloqが読めない行はメモとして残るので、何も失われません。セッションの記録のしかたは、[筋トレ](../strength-workouts/)にあります。

## 保存したルートをたどる

記録画面で、地図上のルートの線をタップするか、**{{label recording.routeOverlay.title}}**を選びます。Veloqは、その競技で、近くから始まるあなたの保存したルートを提案し、そのあとに**{{label recording.routeOverlay.allRoutes}}**が出ます。選ぶまで、何もたどられません。セクションはたどれません。

たどっている間、画面には残りの距離が表示されます。次の曲がり角は前もって表示され、ルートを外れると、その場で表示され、Androidでは1回振動します。曲がり角の案内は、画面に出たままです。オン、オフ、復帰の決まりは、[ルートをたどる](../../routes-and-sections/following-a-route/)にあります。
