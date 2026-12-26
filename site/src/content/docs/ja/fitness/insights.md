---
title: インサイトタブ
description: インサイトのカードが何なのか、なぜこのカードで他ではないのか、意外なカードが出たときにどうするか。
sidebar:
  order: 8
translatedFrom: bb29320ce4a9f231a0fcaa0c52ca3583d56fb853
claims:
  - says: Insights are chosen by rules in the app from your own library, with no model and no server.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/insights/rank.rs#rank
  - says: The Insights tab has an About insights button whose text changes with the sub-tab.
    proof: src/features/insights/lib/aboutCopy.ts
  - says: The total and the number per kind of card are capped.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/insights/rank.rs#MAX_TOTAL
  - says: A card for a fitness milestone compares the latest estimated FTP with a reading 30 to 112 days earlier, is dated by the day the reading cleared its threshold, and leaves after 28 days.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/fitness/derivations/pooled/trends.rs#INSIGHT_STEP_LIFE_DAYS
  - says: A route record needs three attempts.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/records.rs#MIN_ROUTE_RECORD_ATTEMPTS
  - says: Given enough readings, a heart rate variability card is always shown, including when the week shows no clear change.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/wellness.rs#HRV_WORTHWHILE_SPREADS
  - says: Heart rate at a matched pace compares your most recent activities on a section with the ones before them, and needs a number of activities before it gives a direction.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/fitness/derivations.rs#EFFICIENCY_COMPARISON_MIN
  - says: The sheet for a section card shows its ranking terms.
    proof: src/features/insights/lib/aboutCopy.ts
---

**{{label insights.title}}** は、今週のトレーニングについて知っておく価値のあることを短くまとめた一覧です。フィードではありません。カードは少なく、それぞれが何を見つけたかを伝え、その根拠も見せます。

{{walk tab-insights}}

ここにあるものはすべて、あなたのスマホの中で決まったルールによって導き出されます。当てずっぽうのモデルも、見張っているサーバーもありません。ルールは、当てはまるか当てはまらないかのどちらかです。

## 一番上

一覧の先頭には、今日の予定のワークアウトが出ます。今日に予定がなければ明日の分で、その日の自分の計画の行も並びます。ワークアウトの下には、今週出したセクション記録の数も出ます。フォームとそのゾーンは、フィットネスのページとフィードにあります。タブの角には小さな **{{label insights.beta}}** バッジがまだ付いています。カードの調整が続いているからです。

## カード

したことによって、次のようなカードが出ます。

- **セクション記録:** 3 回以上走った、または漕いだセクションでの自己ベスト更新です。その行には、何回の走りの中で最速かが載り、破ったベストが 1 年以上前のものなら、その年月も載ります。ルート記録にも 3 回の挑戦が必要です。
- **同じペースでの心拍数:** よく通るセクションで、同じ強度での心拍数が動いたかどうかを、直近の数回のアクティビティとその前のものを比べて見ます。どのアクティビティを比べたかもカードに出ます。方向を言うには、ある程度の回数が必要で、変化が小さいときは何も言いません。
- **記録を出したときより体力が上がっています:** しばらく前に記録を出した日は、今日より体力が低かった、というカードです。
- **フィットネスの節目:** 推定 FTP やクリティカルスピードが、30 日から 112 日前の値と比べて、触れる価値があるほど動いたときのカードです。値がしきい値を超えた日の日付が付き、28 日後に消えます。
- **HRV:** 今週が先週と比べてどうか。1 週間の中で十分な測定値がそろえば、このカードは必ず答えを出します。「はっきりした変化なし」も、立派な答えです。
- **今週と先週の比較:** 差が気にするほど大きいときに出ます。
- **セクションの傾向またはルートのカード:** 何度も戻ってくる区間で、速くなっている、または遅くなっているときに出ます。
- **セクションの変更:** 直近 2 週間に、検出器があなたのセクションを切り直した、分けた、まとめた、解消した、置き換えた場合、またはルートが統合されたり解消されたりした場合に出ます。何が動いたか、わかるときはその理由も伝え、履歴のその項目を開きます。ごく小さな切り直しや初回の検出は出ません。
- **筋トレのバランスと進歩:** [筋トレと筋肉マップ](../strength-and-the-muscle-map/)を参照してください。

## なぜこのカードなのか

当てはまったカードが、すべて表示されるわけではありません。それぞれが、新しさ、裏付けになる走りの数、数字と場所と日付を挙げているか、自分自身との比較になっているか、で採点されます。上位の数枚が選ばれ、1 種類のカードだけで一覧が埋まることはありません。言うことのない日は、カードも少なくなります。これは意図したものです。

カードをタップすると、数値、その履歴、裏付けのデータが見られます。**{{label insights.howCalculated}}** で計算方法が確認でき、セクションのカードでは **{{label insights.ranking.recency.label}}** や **{{label insights.ranking.improvement.label}}** などの順位付けの項目も確認できます。ヘッダーの **{{label insights.aboutTitle}}** では、いま開いているタブの説明が読めます。

## 4 つのサブタブ

**{{label insights.title}}** は、このタブを **{{label insights.strength}}**(ライブラリに筋トレがあるとき)、**{{label trainingScreen.routes}}**、**{{label trainingScreen.sections}}**(ルートマッチングがオンのとき)と共有しています。

採点の詳細は[インサイトの選ばれ方](../advanced/how-insights-are-chosen/)にあります。
