---
title: 筋トレの数値
description: 重量セット、ボディ図、バランス、伸び、推定 1RM の計算方法。
sidebar:
  order: 6
translatedFrom: 3c5fd0b9a658dd4550d9bdad8a9675abc6bcd713
claims:
  - says: Sets come from the file of a strength activity, or from a session recorded in Veloq, and only active sets count.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/strength/mod.rs
  - says: There are fifteen muscle groups.
    proof: modules/veloqrs/rust/veloqrs/src/strength/muscles.rs#MUSCLES
  - says: A set counts one for each primary muscle and half for each secondary muscle.
    proof: modules/veloqrs/rust/veloqrs/src/strength/aggregate.rs
  - says: A set's volume is its weight times its repetitions, and a set with no repetitions has none.
    proof: modules/veloqrs/rust/veloqrs/src/strength/volume.rs#set_volume_kg
  - says: The diagram has five shades, and each shade's ceiling is a round step.
    proof: modules/veloqrs/rust/veloqrs/src/strength/aggregate.rs#diagram_shade_ceilings
  - says: Progression sets the average of the last two weeks against the average of the first two, and moves at a share of change.
    proof: modules/veloqrs/rust/veloqrs/src/strength/aggregate.rs#progressions_for
  - says: Balance compares quadriceps with hamstrings, chest with upper back, and biceps with triceps, larger side over smaller.
    proof: modules/veloqrs/rust/veloqrs/src/strength/aggregate.rs#BALANCE_PAIRS
  - says: A pair with too few weighted sets in total is not judged, and the total of both sides is what counts.
    proof: modules/veloqrs/rust/veloqrs/src/strength/aggregate.rs#MIN_BALANCE_SIGNAL
  - says: A balance is called out at one ratio and imbalanced at a larger one.
    proof: modules/veloqrs/rust/veloqrs/src/strength/aggregate.rs#WATCH_RATIO
  - says: Estimated one-rep max is weight times one plus repetitions over thirty, for sets of one to ten repetitions only.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/screens/strength.rs#estimated_one_rep_max
  - says: A set can be reassigned to another exercise, and reverted.
    proof: src/features/strength/hooks/useCorrectExercise.ts
---
インサイトの筋トレタブは、セットを数えます。このページでは、1 セットにどれだけの価値があるか、そしてタブの各数値がそれらからどう作られるかを説明します。

筋トレはインサイトのタブで、**{{label insights.strength}}** です。ライブラリに筋トレのセットがあるか、ファイルがまだ届いていない筋トレのアクティビティがあると分かった時点で現れます。

{{walk insights-strength}}

## セットの出どころ

筋トレのアクティビティのファイルには、そのセットが並んでいます。Veloq で記録したセッションにも、セットが並んでいます。数えるのはアクティブなセットだけで、休憩、ウォームアップ、クールダウンは数えません。

## 重量セット

1 セットは、その種目が鍛えるすべての筋肉に計上されます。種目が主に鍛える筋肉は 1、2 番目に鍛える筋肉は 0.5 と数えます。その合計がその筋肉の**重量セット**で、タブの多くの数値がこの単位で表されます。

1 セットの**ボリューム**は、重量に回数を掛けたものです。ホールドやキャリーのように回数のないセットには、ボリュームがありません。

## ボディ図

図は、前面と背面の 15 の筋肉グループを {{fact strength.diagramShades}} 段階の濃さで塗り分けます。各段階の上限はキリのいい数値（10 の累乗の 1、2、2.5、5 倍）で、最も多く使われた筋肉が最上位の濃さに入るように選ばれます。筋肉をタップするか、図の上を押したままなぞると、数値が読めます。

どの筋肉をどの種目が鍛えるかは Veloq 自身の表で、種目のカテゴリーごとに決まっていて、カテゴリーと違う個別の種目には、それぞれ項目があります。

## バランス

**{{label insights.strengthBalance.volumeSplit}}** は、向かい合う 3 組の筋肉で、重量セットを比べます。大腿四頭筋とハムストリングス、胸と上背部、上腕二頭筋と上腕三頭筋です。各組について、大きいほうを小さいほうで割ります。

| 比 | 読み方 |
| --- | --- |
| {{fact strength.watchRatio}} 未満 | バランスがとれている |
| {{fact strength.watchRatio}} 以上 {{fact strength.imbalancedRatio}} 未満 | 注意したい |
| {{fact strength.imbalancedRatio}} 以上 | アンバランス |
| 片方がゼロ | {{label insights.strengthBalance.oneSided}} |

両側を合わせた重量セットが {{fact strength.minBalanceSets}} 未満の組は、比にかかわらず除外されます。2 セット対 1 セットは、20 セット対 10 セットと同じ比ですが、伝えられることははるかに少ないからです。どちらの側が良いとも言いません。

## 伸び

伸びは、見ている週のうち直近 2 週間の平均重量セットを、最初の 2 週間と比べます。{{fact insights.volumeChangePercent}} パーセント以上の変化は増加または減少と呼び、それより小さいものは横ばいです。最初の 2 週間に何もなく、その後に何かある筋肉は、増加と読みます。

## 推定 1RM

1 回から 10 回のセットでは、推定値は 重量 × (1 + 回数 ÷ 30) です。その範囲外のセットには、推定値がありません。種目をタップすると、ベストセット、ベストボリューム、時間経過に沿った推定 1RM、すべてのセッションが見られます。

## 種目を修正する

時計がセットの名前を間違えることがあります。アクティビティの種目で、セットを選び、実際の種目を選べて、**{{label strength.revertCorrection}}** で元に戻せます。タブは、修正後のセットを数えます。
