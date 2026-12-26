---
title: どの数値が採用されるか
description: 2 つのソースが同じアクティビティ、あるいは同じ日の睡眠、体重、心拍を持っているとき、何が起きるか。
sidebar:
  order: 1
translatedFrom: 4a44b0d06651a3d5a0df3182cefefee19b6ef15c
claims:
  - says: An activity from a second source joins the row that already holds it, found by its source's own reference first.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/ride_sources.rs
  - says: Otherwise a file carrying both a recording device's serial number and creation time joins the row with the same pair.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/ride_identity.rs#existing_ride_for
  - says: Failing that, an activity joins the row with the same sport that started within the tolerance, a sport the file could not name matches any, and an exact sport is tried first.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/ride_identity.rs#existing_ride_for
  - says: For a lift, one side of which this phone recorded, two lifts are one workout when they run at once for at least half of the shorter, even when their starts are apart.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/ride_identity.rs#overlapping_lift_for
  - says: Garmin and intervals.icu each name an activity once, so a row that holds one of their activities does not take a second from the same source.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/ride_door.rs#exclusive
  - says: When more than one row fits, nothing is linked and the activity is stored as a row of its own.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/ride_identity.rs#Ambiguous
  - says: Each part of an activity is stamped with the source that last wrote it, and the parts are the points, the sample series, the laps, the figures, the zones, the intervals.icu figures and the exercise sets.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/ride_parts.rs#stamp
  - says: A source that joins a row adds its reference to it, and each part it gives is stamped with it, while a part it does not give keeps the source that gave it.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/ride_parts.rs#stamp
  - says: A phone lift paired by hand with a recording of the same day becomes one row, and the phone's session, sets and sources move onto it, with its file kept beside the other.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/lift_pairing.rs#pair_lift
  - says: A pairing made by hand is held by the row's sources, which are asked before anything else, so a later sync finds the pair rather than undoing it.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/ride_door.rs#held
  - says: A phone recording of a lift that the athlete parted from its pair is never paired again by Veloq, from either side.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/lift_pairing.rs#holds_parted
  - says: The phone's own upload of a lift is that lift's copy on intervals.icu, so it is not a second workout beside the watch's copy.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/lift_pairing.rs#own_lift_upload
  - says: A source that stops serving an activity is marked gone, not deleted.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/ride_sources.rs
  - says: A wellness day resolves group by group, and the first source in the order that holds any value of the group gives the whole group.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/wellness_resolve.rs#PRECEDENCE
  - says: Fitness, fatigue, ramp rate and eFTP come from intervals.icu alone, and are blank without it.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/wellness_resolve.rs#LOCAL_LAST
  - says: HRV, resting heart rate, sleep, steps, VO2 max, weight and body fat are tried in intervals.icu, Garmin, Health Connect, Apple Health, then imported files.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/wellness_resolve.rs#DEVICES
  - says: An account export's daily summaries, sleep, HRV, weighings and VO2 max are stored as imported files' wellness, one day at a time.
    proof: modules/veloqrs/rust/veloq-import/src/wellness.rs#read
  - says: The watch's own monitoring, sleep, HRV and weight files in an account export fill the days and figures its JSON lacks, and the JSON leads on a day both hold.
    proof: modules/veloqrs/rust/veloq-import/src/wellness.rs#into_days
  - says: Soreness, fatigue, stress, mood and motivation come from intervals.icu alone.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/wellness_resolve.rs#SelfReport
  - says: Your connector order puts the connectors you list first, and leaves the rest after them in the default order.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/wellness_resolve.rs#from_connectors
  - says: Taking wellness from one connector only gives that connector's rows alone.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/wellness_resolve.rs#from_connectors
  - says: The order is shown when two or more connectors are held, and changing it resolves every wellness day again.
    proof: src/features/settings/components/WellnessConnectorOrder.tsx#WellnessConnectorOrder
---
ライブラリは、アクティビティがどう届いても、ソースが自分用のアクティビティを名指ししていない限り、各アクティビティを 1 つだけ持ちます。また、何個のソースが報告しても、各日の数値を 1 つだけ持ちます。このページでは、Veloq がどれをどれと決めるか、そして何が 2 つのままになるかを説明します。

## 1 つのアクティビティ、複数のソース

アクティビティは、intervals.icu、Garmin キー、ファイル、このスマホでの記録から届くことがあります。どれかからのアクティビティを保存する前に、Veloq はライブラリがすでに持っているかを確かめます。

{{diagram ride-from-several-sources}}

ソースが自分のアクティビティに付ける参照のほかに、2 つのことが問いを決めます。

- デバイスが書いたファイルには、デバイスのシリアル番号と、ファイルが作られた時刻が入っています。保存済みのアクティビティが同じ組を持っていれば、それらは 1 つのアクティビティです。ヘッドユニット自身のファイルと、そのコピーは、これで出会います。
- そうでなければ、開始とスポーツが決めます。2 つの開始が互いに {{fact rides.sameStartSeconds}} 秒以内なら、1 つとみなされます。スポーツを特定できないファイルは、どのスポーツにも一致しますが、正確なスポーツでの一致が先に試されます。このスマホで記録した筋トレは、その走った時間が次に試され、それは次のセクションで説明します。

保存済みのアクティビティが複数当てはまるときは、Veloq は何もリンクせず、そのアクティビティを自分用の行として保存します。

行に加わったアクティビティは、このソースがそれを持っていることを記録します。ソースがのちにそのアクティビティを提供しなくなると、記録は「消えた」とマークされ、アクティビティは残ります。

## 筋トレは、走った時間で照合する

1 回の筋トレのセッションについて、時計とスマホの記録は、2 つ目を最初のあとに始めるので、数分違いで始まることがよくあります。そのため、片方がこのスマホで記録した筋トレのときは、Veloq はまず開始のルールを試し、それで行が見つからなければ、次のルールを試します。2 つの筋トレは、短いほうの少なくとも半分のあいだ同時に動いていれば、1 つのワークアウトです。

このルールが対象とするのは、筋トレのセッションと、筋トレの系統に入る、トラックのないワークアウトです。持久系のセッションは対象外です。2 つのセッションが、1 つでなくても重なることがあるので、開始のルールだけを使います。開始のルールと同じく、保存済みの筋トレが複数当てはまるときは、何もリンクされません。

Veloq が見つけてくれないペアは、筋トレのページから手で作れます。手順は、[筋トレのワークアウト](../../../recording/strength-workouts/)のページにあります。

## 2 つのままのもの

Garmin と intervals.icu は、それぞれアクティビティを 1 度だけ名指しします。そのため、行がすでにそのどちらかのアクティビティを持っているときは、同じソースからの 2 つ目のアクティビティは別のアクティビティで、自分用の行のままです。ファイル、スマホの記録、ヘルスのセッションは、アクティビティを 1 度だけ名指しはしないので、1 つのアクティビティの 2 つのファイルは、行を共有します。

スマホ自身が intervals.icu に送る筋トレのアップロードは、その筋トレのコピーで、時計のコピーの隣にある 2 つ目のワークアウトではありません。アスリートがペアから切り離したスマホの記録は、アスリートが手でペアにするまで、Veloq がどちら側からも二度と照合しません。

## どのソースがどの部分を出したか

アクティビティは、1 つのものではありません。行は、各部分について、どのソースが出したかを保持します。保存された点、サンプルの系列（心拍、パワーなど）、ラップ、採点された数値、各ゾーンの時間、intervals.icu が出した数値、種目のセットです。部分には、最後にそれを書いたソースが付きます。同じソースがもう一度書いても、何も変わりません。

行に加わるソースは、自分の参照をそこに加えます。そのソースが出す部分には、そのソースの印が付き、出さない部分は、それを出したソースを保ちます。

## 1 日、複数のソース

ウェルネスの日は、intervals.icu、Garmin、Health Connect、Apple ヘルスケア、インポートしたファイルからの数値を持つことがあります。1 日は、数値の各**グループ**を、1 つのソースから表示します。

| グループ | 試す順 |
|---|---|
| フィットネス、疲労、ランプレート、eFTP | {{label sources.kind.intervals}} のみ。なければ空欄 |
| HRV、安静時心拍数、睡眠、歩数、VO2 max、体重、体脂肪 | {{label sources.kind.intervals}}、{{label sources.kind.garmin}}、{{label sources.kind.healthConnect}}、{{label sources.kind.appleHealth}}、{{label sources.kind.files}} |
| 筋肉痛、疲労感、ストレス、気分、やる気 | {{label sources.kind.intervals}} のみ |

{{diagram wellness-day-resolves}}

インポートしたファイルが最後なのは、何もそれを更新しないからです。アカウントのエクスポートは、その概要と、時計自身の睡眠、HRV、モニタリング、体重のファイルから、古い日々を持ち込み、両方が持つ日では、動いているソースが先に立ちます。

リストの中で、グループのどれかの値を持つ最初のソースが、グループ全体を出します。そのため、睡眠の長さと睡眠スコアが、別のソースから来ることはなく、HRV は、それが来た行の方法を保ちます。

## 順番を変える

2 つ以上のソースが接続されていると、アカウントのページがそれらを一覧し、**{{label sources.wellnessOrder.title}}** を表示します。{{label sources.wellnessOrder.rule}}

{{gallery sources-list two-sources}}

{{gallery wellness-connector-order two-connectors}}

設定した順番は、そのコネクターが提供するすべてのグループに適用されます。リストから外したコネクターは、既定の順番で、リストにあるものの後ろに続きます。**{{label sources.wellnessOrder.useFrom}}** を 1 つのコネクターに設定すると、測定された数値にはさらに踏み込みます。HRV、安静時心拍数、睡眠、歩数、VO2 max、体重、体脂肪は、そのコネクターの行だけから来ることになり、持っていない日は、値を表示しません。フィットネス、疲労、ランプレート、eFTP、その日の調子のスコアは変わりません。ほかのソースが持つ数値は隠されるだけで、削除されません。

順番を変えると、すべてのウェルネスの日が更新され、そのあいだ、アプリがそう伝えます。
