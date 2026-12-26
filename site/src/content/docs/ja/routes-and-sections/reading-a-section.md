---
title: 区間の読み方
description: 区間のページにあるタイムの意味と、一部が推定と印されている理由。
sidebar:
  order: 3
translatedFrom: af4f7f3c366cedc5786e211acf7e4d74da480c32
claims:
  - says: Every pass is timed between two gates, one across the start of the section and one across the end.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/sections/lap_timing.rs
  - says: A pass that stops short of a gate has the missing ground added at its own speed, and a long reach marks the time as estimated.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/sections/lap_timing.rs#ESTIMATED_FROM_PROJECTED_M
  - says: The section page lists the quickest five efforts in each direction.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/sections/progress.rs#BEST_EFFORTS
  - says: With six or more efforts the trend compares the median of the latest three with the median of the three before. With three to five it compares the latest with the first.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/sections/progress.rs#improvement_signal
  - says: The trend on the page reads the efforts in the chosen range and names the month of the oldest one it compared.
    proof: src/features/routes/lib/sectionProgress.ts
  - says: The section's trend on Insights counts only efforts within a number of days of the latest.
    proof: modules/veloqrs/rust/veloqrs/src/stats/trend.rs#TREND_REACH_DAYS
  - says: A pass that is further from a gate than the matcher's slack has no time and is never ranked.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/sections/lap_timing.rs
  - says: The page says why an end stops where it does from the reason the last detect kept nearest that end, and draws no line for an end with none.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/sections/ledger_details.rs#end_reasons
---

区間のページは、その区間を通ったすべての記録を順に並べたリストです。

## タイムの取り方

Veloq は、区間のスタートと終わりに、道を横切る線を1本ずつ引きます。タイムは、その2本の間にかかった時間です。端末がたまたまどこで点を記録したかは関係ありません。線をまたいだ瞬間は、線の両側にある2つの点の間から計算するからです。 <!-- figure: a count of the fixes either side of a crossing, not a constant -->

記録を数メートル遅れて始めた場合や、数メートル手前で止めた場合は、その端でのスピードで足りない距離を足します。足した距離が {{fact sections.estimatedFromMetres}} メートル以上のときは、ラップの一覧でそのタイムに **{{label sections.estimated}}** と印が付きます。それより短ければ、線をまたぐときの誤差の範囲なので、タイムはそのままです。

{{gallery section-lap-list estimated-lap}}

ゲートに十分近づかなかったアクティビティには、タイムがありません。訪問としては数えますが、順位は付きません。

## 始まりと終わり

あなたの多くのアクティビティがセクションの端で始まる、または終わるとき、ページはそう書きます。その区間にあるアクティビティのうち、そこで始まる、または終わるものがいくつか、先へ続くものがいくつかが出て、その先のセクションはタップ 1 回で見られます。セクションがそのような場所で終わるのは、十分な数の通行がその先へ続かないあいだだけなので、より多くが続くようになれば、より長い線があとに続くことがあります。規則は[セクションの見つけ方](../advanced/how-sections-are-found/)にあります。理由の記録がない端には、行が出ません。名前を付けた、固定した、手で描いたセクションも、あとの検出が理由を残すまでは同じです。

## ベストエフォート

ページには、方向ごとに速い方から {{fact sections.bestEfforts}} 件の記録が並びます。区間を逆向きに走るときは別のリストになります。上りと下りは同じ坂ではないからです。

{{walk section-best-efforts}}

## トレンド

トレンドは、最近の記録がそれ以前と比べてどうかを示します。記録が6件以上あれば、最新の3件の中央値を、その前の3件の中央値と比べます。3件から5件なら、最新を最初と比べます。3件未満では何も言いません。2点ではトレンドとは呼べないからです。 <!-- figure: the sentence counts efforts, not a constant -->

ページは選んだ期間の記録を読み、文には比べた中でいちばん古い記録の月が「2025年12月まで遡って」のように入ります。インサイトにある区間のカードも同じように遡りますが、最新の記録の {{fact routes.trendReachDays}} 日前で止まります。何年も前によく走って今月に1回だけ走った区間が、その何年分を根拠に「速くなった」と言われることはありません。

## 小さな引き直し

検出器がセクションの線を引き直しても、地面がほとんど動かないことがときどきあります。履歴は、そのたびに行を出しません。続けて起きたものを、目立たない 1 行にまとめ、その期間の日付、引き直しの回数、地面が同じであることを書きます。履歴が伝えるのは、地面や端が動いた引き直しだけです。

## 信頼度

それぞれの区間には、その線の上に他のアクティビティがいくつ、どれだけ近く重なっているかから出した信頼度のスコアが付きます。線の上のアクティビティが多く、線に近いほど、スコアは上がります。
