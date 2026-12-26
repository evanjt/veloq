---
title: カーブとベストエフォート
description: パフォーマンスのページにあるパワーカーブとペースカーブ、そして自己記録を並べるベストエフォートの画面。
sidebar:
  order: 6
translatedFrom: c9e55712c7fe8282b2dc43e43b6a3d018476c10e
claims:
  - says: The power curve is best power for each duration, and the pace curve is best time for each distance.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/fitness/curves_local.rs#POWER_DURATIONS
  - says: The FTP line on the power curve is the cycling FTP the Thresholds page shows, from intervals.icu's sport settings or a file, never an estimate.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/fitness/sport_settings.rs#cycling_ftp
  - says: The chart tells you when its curve was worked out on the phone.
    proof: src/features/stats/components/PowerCurveChart.tsx
  - says: The pace chart shows D' and R² beside the model intervals.icu serves.
    proof: src/features/stats/components/PaceCurveChart.tsx
  - says: The best efforts screen lists cycling, running and swimming records at set checkpoints.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/screens/bests.rs#POWER_CHECKPOINTS_S
  - says: A best that is new since you last looked is marked.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/fitness/bests_seen.rs
  - says: A new best shines on its row, and a line under the period chips names the sports with something new.
    proof: src/features/fitness/screens/BestEffortsScreen.tsx
  - says: An activity's page lists the one year and all time bests it holds or held, and a best it gave up says when and why.
    proof: src/features/activity/lib/activityBests.ts
---

{{label fitnessScreen.places.performance}} のページは、「自分が出せる最高はどれくらい?」という問いに、あらゆる長さの努力についてまとめて答えます。

{{walk tab-fitness}}

## カーブ

スポーツと期間を選びます。**{{label stats.powerCurve}}**(サイクリング)は、数秒から2時間ほどまでの、各時間での自己ベストのパワーを下に沿って描きます。短い努力は左、長い努力は右にあるので、スプリンターが得意な人とタイムトライアルが得意な人では、線の形が違います。Veloq があなたの体重を知っていれば、キログラムあたりのワットにも切り替えられます。

ランニングにも同じように **{{label stats.paceCurve}}** があり、時間の代わりに距離を使います。スイミングにも専用のものがあります。点をタップすると、その記録を出したアクティビティが開きます。

カーブには2つのものが載ります。

- 破線の **FTP の線**。ラベルは「FTP setting」です。intervals.icu のスポーツ設定にある FTP を読んでいます。
- クリティカルパワー(CP)と W'(ランニングでは D')を持つ**モデル**。これらは intervals.icu のモデルで、intervals.icu がカーブを配信しているときだけ表示されます。Veloq が独自にフィットすることはないので、スマートフォンで計算したカーブには、ベスト記録だけが出てモデルは出ません。

カーブがスマートフォン上で、あなた自身のアクティビティから計算されたときは、チャートにはっきりそう書かれます。

**推定 FTP**(eFTP)は intervals.icu が配信した値で、それがなければ空欄です。

ランニングでは、**勾配補正ペース**のスイッチで intervals.icu のカーブに切り替わります。Veloq 自身では計算しないので、intervals.icu がなければ表示するものがありません。

## ベストエフォート

フィットネスタブの上にあるトロフィーをタップすると、**{{label bestEffortsScreen.title}}** が開きます。

{{walk fitness-best-efforts}}

期間(1週間から全期間まで)を選ぶと、スポーツごとにカードが出ます。

- **サイクリング:** 5秒から2時間まで。 <!-- figure: the checkpoints of the best efforts screen, a list not a constant -->
- **ランニング:** 400 m からマラソンまで。マイルとハーフマラソンも入っています。 <!-- figure: the checkpoints of the best efforts screen, a list not a constant -->
- **スイミング:** 100 m から 1500 m まで。 <!-- figure: the checkpoints of the best efforts screen, a list not a constant -->

サイクリングはワット、ランニングとスイミングはタイムが先頭に来ます。行をタップすると、その記録を出したアクティビティが開きます。ライブラリに一度もないスポーツのカードは出ません。ランナーならランニングだけが見え、サイクリングはパワー付きのサイクリングのアクティビティが入ったときに現れます。どれもないライブラリでは、代わりに1行だけ表示されます。

前回見てから新しくなったベストには印が付きます。トロフィーが光り、期間のチップが目立ち、行の値が金色に光り、日付が記録の色になります。画面読み上げでは、その行で「{{label common.newBest}}」と読み上げられます。チップの下の1行には、新しい記録があるスポーツとともに「{{label bestEffortsScreen.newSince_other}}」、なければ「{{label bestEffortsScreen.nothingNew}}」と出ます。ベストが新しいとされるのは、別のアクティビティが今それを保持していて、そのアクティビティが前回の訪問の1週間前以降に始まっていて、しかも記録が前に見たものを上回っているときだけです。後からスマートフォンに届いた古い履歴には印が付きません。ベストが期間から外れた場合、値がより高く計算し直された場合、期間が空になった場合でも、あなたが見た値は下がりません。

試験的な **{{label bestEffortsScreen.climbingBests}}** カードは、試験的機能の設定でオンにできます。[試験的機能](../../data/advanced/experimental-features/)をご覧ください。

## アクティビティの上で

1 年または全期間のベストを持っている、またはかつて持っていたアクティビティは、最初のページの **{{label activityDetail.bestHeld.title}}** にそれを一覧にします。各行にはチェックポイントと数字が出て、そのアクティビティがまだ持っているかどうかが続きます。手放したベストには、いつ、なぜかが書かれます。上回られた、アクティビティが削除された、データソースが変わった、ベストが 1 年の枠から外れた、のいずれかです。上回られたベストには、それを取ったアクティビティの名前が出て、押すと開きます。Veloq が最初に見たときにすでに持たれていたベストは、開始日を主張しません。

## 詳細

フィット、期間の窓、毎日の eFTP については、[パワーカーブとペースカーブ](../advanced/power-and-pace-curves/)をご覧ください。
