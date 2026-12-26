---
title: 筋トレと筋肉マップ
description: 筋トレタブの内容、筋肉マップ、バランス、伸びの読み方、そしてウォッチが間違えたセットの直し方。
sidebar:
  order: 9
translatedFrom: 3b6cde607c75ae6edf3e58c9d57ccf6c6d7136c1
claims:
  - says: Sets come from the file of a strength activity, or from a session recorded in Veloq, and only active sets count.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/strength/mod.rs
  - says: There are fifteen muscle groups.
    proof: modules/veloqrs/rust/veloqrs/src/strength/muscles.rs#MUSCLES
  - says: A set counts one for each primary muscle and half for each secondary muscle.
    proof: modules/veloqrs/rust/veloqrs/src/strength/aggregate.rs
  - says: Balance compares quadriceps with hamstrings, chest with upper back, and biceps with triceps.
    proof: modules/veloqrs/rust/veloqrs/src/strength/aggregate.rs#BALANCE_PAIRS
  - says: A pair with too few weighted sets in total is not judged.
    proof: modules/veloqrs/rust/veloqrs/src/strength/aggregate.rs#MIN_BALANCE_SIGNAL
  - says: Estimated one-rep max is for sets of one to ten repetitions only.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/screens/strength.rs#estimated_one_rep_max
  - says: A set can be reassigned to another exercise, and reverted.
    proof: src/features/strength/hooks/useCorrectExercise.ts
  - says: Equipment holds bars, plates and fixed weights, and is shared and imported as a file.
    proof: src/app/strength-equipment.tsx
---

**{{label insights.title}}** の下にある **{{label insights.strength}}** タブは、あなたのセットを「どこにトレーニングが向かっているか」という絵にします。ライブラリに筋トレのセッションがあると表示されます。

{{walk insights-strength}}

期間を1週間から6か月の間で選びます。セットは、筋トレのアクティビティのファイル(たとえばウォッチのもの)か、Veloq で記録したセッションから来ます。数えるのは本番のセットだけです。休憩、ウォームアップ、クールダウンは数えません。

## 筋肉マップ

体の前と後ろを描き、15の筋肉グループがそれぞれどれだけ働いたかで色の濃さを変えます。濃いほど多く働いています。色は、その期間でいちばん働いた筋肉を基準にした相対的なものなので、マップが示すのは仕事がどこに向かったかで、足りていたかどうかではありません。

筋肉をタップするか、マップの上を長押ししてなぞると、その筋肉の値と、どの種目が効いたかが見られます。

種目が使う筋肉は、Veloq 独自の種目タイプ別の表で決まります。たとえばバックスクワットは大腿四頭筋の種目として数えます。目安であって、検査ではありません。描かれる体は、プロフィールの性別に従います。

## 重み付きのセット

1セットは、主に使う筋肉には丸ごと1、補助の筋肉にはそれぞれ半分として数えます。ベンチプレスは、胸のセットが1、上腕三頭筋と肩にそれぞれ半セットです。回数とボリュームも同じように半分にするので、1つの種目が二重に数えられることはありません。

## バランス

**{{label insights.strengthBalance.volumeSplit}}** は、ペアの片側をもう片側と比べます。大腿四頭筋とハムストリング、胸と上背部、上腕二頭筋と上腕三頭筋です。ボリュームがどれだけ偏っているかを、近い、注意して見る、大きく離れている、**{{label insights.strengthBalance.oneSided}}** のように伝えます。どちらかが良いと決めつけることはありません。両側を合わせてもセットがほとんどないペアは、ノイズで判定せずに表示しません。

## 伸び

選んだ期間にかかわらず、伸びは直近4週間を見ます。直近2週間の平均を、その前の2週間と比べます。15パーセント以上動いたら、上昇か下降として表示されます。

## 1つの種目

種目をタップすると、ベストセット、推定1RM、ベストのボリューム、1RM の推移、すべてのセッションが見られます。1RM は1回から10回のセットからの推定なので、20回のセットは計算に入りません。

## ウォッチが間違えたとき

アクティビティを開き、**{{label activityDetail.tabs.exercises}}** を開きます。名前が間違っているセットを選び、**{{label strength.changeExercise}}** をタップして正しい種目を選びます。**{{label strength.revertCorrection}}** で元に戻せます。

ウォッチを並行して動かしながら Veloq で記録した筋トレでは、回数や重量がウォッチのファイルと違うセットの下に、ウォッチの数値が出ます。タップするとその数値を採用します。そうするまで、セットはあなたが記録したとおりのままです。

## 器具

Veloq で筋トレのセッションを記録するなら、**{{label strength.equipment.title}}**(記録、筋トレの設定の下)にバー、プレート、固定ウェイトを登録できます。記録中、Veloq がバーの両側に付けるものを教えてくれます。

## 詳細

計算は[筋トレの数値](../advanced/strength-figures/)に、インサイトのカードは[インサイトタブ](../insights/)にあります。
