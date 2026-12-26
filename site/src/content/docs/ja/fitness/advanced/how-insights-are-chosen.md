---
title: インサイトの選ばれ方
description: インサイトにカードが現れる条件、カード同士の順位の付け方、外されるものがある理由。
sidebar:
  order: 5
translatedFrom: 38a0e1f0e61a1960e74d8ecee1d5c799e91a855b
claims:
  - says: Insights are chosen by rules in the app's engine from your own library, with no model and no server.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/insights/rank.rs#rank
  - says: The section trend card counts the sections that got faster and slower, and lists the faster ones first by their gain, then the unchanged ones, then the slower ones by their loss.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/insights/section_trend.rs#by_relative_change
  - says: One route with a recent record or a trend gets a card of its own, and two or more share one card that counts them.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/insights/route.rs#candidate
  - says: A section that changed is named once, by its newest change, and only so many changed sections are named at a time.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/insights/section_changed.rs#LIMIT
  - says: A card's triggering event must be recent enough, and the age limit differs by card.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/insights/rank.rs#window_days
  - says: Some cards need a minimum number of efforts before they speak.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/insights/efficiency.rs#MIN_EFFORTS
  - says: A heart rate trend compares a section's most recent activities with the ones before them, needs a number of activities before it gives a direction, and a change past its margin and over a share of mean heart rate.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/fitness/derivations.rs#efficiency_claim
  - says: A card's score is the sum of its priority, confidence, card kind, specificity, self comparison, signal and section terms.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/insights/rank.rs#score
  - says: Specificity gives credit for a number, a place and a date other than now, read from what the card says rather than its words, so a card ranks the same in every language.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/insights/rank.rs#specificity
  - says: Signal gives credit for a move between half and two standard deviations, and less above that.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/insights/rank.rs#signal
  - says: Confidence is the observations behind a card over the number at which that kind of card is as sure as it gets, up to one.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/insights/mod.rs#confidence_from
  - says: A card that compares you with yourself earns a bonus.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/insights/rank.rs#temporal_self
  - says: A section's relevance is a weighted blend of recency, improvement, unusualness and engagement.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/sections/ranking/pooled.rs#compose
  - says: Recency falls off with the days since the section was last ridden.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/sections/ranking.rs#recency_score
  - says: The total and the number per kind of card are capped, and an improvement waiting outside a kind's slots takes the place of a decline inside them.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/insights/rank.rs#MAX_TOTAL
  - says: A section story about a section a recent record or a stronger story already covers is left out.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/insights/rank.rs#COVERED_BY_STORY
  - says: A card for a fitness milestone compares the latest estimated FTP with a reading 30 to 112 days earlier, is dated by the day the reading cleared its threshold, and leaves after 28 days.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/fitness/derivations/pooled/trends.rs#INSIGHT_STEP_LIFE_DAYS
  - says: A route record needs three attempts.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/records.rs#MIN_ROUTE_RECORD_ATTEMPTS
  - says: A week against last week appears when the change reaches a share.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/insights/period_comparison.rs#is_material
  - says: A heart rate variability card is always given, including when the week shows no clear change.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/wellness.rs#HRV_WORTHWHILE_SPREADS
  - says: The strength cards need a month with a number of weighted sets.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/insights/strength.rs#MIN_SETS
  - says: The sheet for a section card shows its ranking terms.
    proof: src/features/insights/lib/aboutCopy.ts
---
インサイトは短いリストです。Veloq はライブラリを調べて、伝える価値のあるものを探し、古いものや裏づけの薄いものを外し、残りに順位を付けて、上位の数枚を表示します。すべてアプリのエンジン内のルールで、あなた自身のデータに対して動きます。モデルは使わず、スマホの外には何も出ません。

{{diagram insight-is-chosen}}

## ゲート

カードは、スコアが付く前に 2 つのチェックを通る必要があります。

**十分に新しいこと。** カードの元になる出来事は、最近起きたものでなければなりません。カードのウィンドウは、独自のものがなければ {{fact insights.asked.activeWindowDays}} 日です。

| カード | ウィンドウ |
| --- | --- |
| 最近のセクション記録 | 直近 {{fact insights.recentPrWindowDays}} 日 |
| 変化があったセクション | 直近 {{fact insights.sectionChangeWindowDays}} 日 |
| 先週との比較 | 今週 |
| 超えられそうな記録 | 直近 {{fact insights.staleCrossingWindowDays}} 日以内にフィットネスが増加幅を超えた |

超えられそうな記録が出るのは、フィットネスが、記録を出した日の水準より {{fact insights.staleMinGainPercent}} % 上へ上がったばかりで、{{fact insights.staleCrossingWindowDays}} 日前にはそこまで上回っていなかったときです。記録は古くても {{fact insights.staleRecordMaxAgeDays}} 日以内で、セクションを最後に走ったのが {{fact insights.staleThresholdDays}} 日以上前で、最新の eFTP またはクリティカルスピードの値が {{fact insights.staleCrossingWindowDays}} 日以内のものです。ずっと前に古い記録を上回ってそのまま落ち着いているフィットネスは、出ません。

**十分に繰り返されていること。** トレンドには、トレンドと呼べるだけの努力の裏づけが必要です。マッチしたペースでの心拍のトレンドは、セクション上の各アクティビティから 1 回の努力を取り、直近 {{fact insights.efficiencyRecentBlock}} 件のアクティビティを、その前の最大 {{fact insights.efficiencyBaselineBlock}} 件（どれも {{fact insights.efficiencyOldestDays}} 日より古くないもの）と比べます。方向を出すには {{fact insights.efficiencyComparisonActivities}} 件のアクティビティが必要で、2 つのブロックを埋めるには足りないときは、ブロックは小さくなります。セクションのページは、代わりに選んだ範囲を描きます。超えられそうな記録には、過去に少なくとも {{fact insights.staleMinTraversals}} 回の通過が必要で、最近のセクション記録には、そのセクションで少なくとも {{fact insights.recentPrMinOutings}} 回の走行が必要です。

## スコア

ゲートを通ったカードには、それぞれスコアが付きます。項目は足し合わされ、最大のものはカード自身の優先度です。

| 項目 | 加わるもの |
| --- | --- |
| 優先度 | カードの優先度が 6 を下回る段階ごとに {{fact insights.priorityStep}}。優先度が最も高いカードがいちばん高いスコアになる |
| 確からしさ | 最大 {{fact insights.confidenceWeight}}。カードの裏づけとなる努力の数に比例 |
| カードの種類 | 種類ごとの基礎点。セクション記録と心拍のトレンドは高く、先週との比較は低い |
| 具体性 | カードが数値、場所、今日以外の日付を挙げているほど多い。どの言語で読んでも同じ |
| 自分との比較 | 自分の過去と比べるカードに {{fact insights.temporalSelfBonus}} |
| シグナル | 変化が、自分のばらつきの標準偏差の 0.5 倍から 2 倍のあいだにあるとき最も高く、それより上では下がり、下では加わらない |
| セクションの関連度 | 最大 {{fact insights.rankingWeight}}。エンジンが高く評価するセクションのカード向け |

確からしさは、努力の数を、その種類のカードが最大限に確かになる数で割ったもので、上限は 1 です。その数は種類ごとに違うので、2 回の努力に基づくトレンドは、同じトレンドが 10 回に基づくときより下に並びます。再作成されたセクションのように、数える努力がないカードには、確からしさがまったく付かず、優先度と種類で順位が決まります。

### セクションの関連度

セクションの関連度は、4 つを混ぜたものです。最も効くのは新しさで、そのセクションを最後に走ってからの日数とともに、約 6 か月の時定数で下がります。次が改善で、直近 3 回の努力の中央値を、その前の 3 回と比べたものです。最新のものより {{fact routes.trendReachDays}} 日を超えて古いものは数えず、シートは比較がさかのぼる月を示します。意外さは、最新の努力が普段からどれだけ離れているか、そして関与は、いちばんよく走るセクションに対して、このセクションをどのくらいの頻度で走るかです。セクションのカードのシートには、**{{label insights.ranking.title}}** の下にこれらが並びます。{{label insights.ranking.recency.label}}、{{label insights.ranking.improvement.label}}、{{label insights.ranking.anomaly.label}}、{{label insights.ranking.engagement.label}} です。

## 残るもの

リストが残すカードは最大 {{fact insights.maxTotal}} 枚です。同じ種類は {{fact insights.maxPerCategory}} 枚までで、セクション記録だけは 3 枚目の余地があります。セクションのストーリーは、全体で最大 {{fact insights.sectionStories}} 件で、最近の記録やより強いストーリーがすでにカバーしているセクションのストーリーは外れます。ある種類の枠に悪化が入っていて、枠の外に改善が待っているときは、改善が悪化の場所に入ります。

## 外されたものを見る

同期のたびに、Veloq は、リストが表示したカードと外したカード、そして外したルールを保存します。外されたカードは、そのルールとともに **{{label backgroundJobs.log.title}}** に出ます。表示されたカードは、目立たないエントリーをオンにすると一覧に出ます。バックアップにはこれらの行が入り、サインアウトで消えます。

## カードが現れるとき

トリガーの一部は、単純なしきい値です。

- フィットネスのマイルストーン: 推定 FTP が、30 日から 112 日前の値に比べて {{fact insights.ftpRiseWatts}} ワット上がったか、{{fact insights.ftpFallWatts}} ワット下がったとき。カードの日付は、値がしきい値を越えた日で、28 日後に消えます。ランニングとスイミングでは、ペースの不感帯を超える向上はすべて数え、低下は {{fact insights.paceFallPercent}} パーセントで数えます。
- セクション記録: セクションでの新しいベスト。行には、何回の努力のうち最速かが出て、破ったベストが 1 年より前のものであれば、その月と年が出ます。ルートの記録には 3 回の挑戦が必要です。
- 先週との比較: 変化が {{fact insights.volumeChangePercent}} パーセントに達したとき。
- 心拍のトレンド: 95 パーセント区間の {{fact insights.efficiencyMargins}} 倍を超え、平均心拍の {{fact insights.efficiencyChangePercent}} パーセントを超え、丸めたあとで少なくとも {{fact insights.efficiencyMinHrChangeBpm}} bpm の変化が必要です。新しいと数えるのは、直近 {{fact insights.efficiencyNewClaimDays}} 日以内にそのセクションへアクティビティが入り、同じ変化が {{fact insights.efficiencyNewClaimDays}} 日前にはまだなかったときだけです。心拍のトレンドは、向きに関わらず、根拠の強さの順に並びます。
- 心拍変動: 直近 {{fact insights.hrvWindowDays}} 日で読み、必ず何かを伝えます。はっきりした変化がないという場合も含みます。
- 筋トレ: 重量のあるセットが少なくとも {{fact insights.strengthMinSets}} 回ある月。バランスや伸びの読み方は、[筋トレの数値](../strength-figures/)にあります。

どのカードのシートにも **{{label insights.howCalculated}}** があり、そのカードの計算方法が出ます。

{{walk insight-sheet}}
