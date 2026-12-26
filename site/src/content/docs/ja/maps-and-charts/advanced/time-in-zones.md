---
title: ゾーン内の時間
description: アクティビティの心拍ゾーンとパワーゾーンの出どころ、そして各ゾーンの時間の数え方。
sidebar:
  order: 5
translatedFrom: 8c5f373e8a983acb88b7809c7c80c56c7509e34a
claims:
  - says: The heart-rate bands of an activity are the first of the activity's own zones, the sport's zones in your sport settings, and a default fraction of max HR.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/screens/zones.rs#hr_zone_bounds
  - says: The default zones top out at 0.6, 0.7, 0.8, 0.9 and 1.0 of max HR.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/screens/zones.rs#DEFAULT_HR_ZONE_UPPER_FRACTIONS
  - says: A bound belongs to the zone it closes, and a reading above the top bound is in the top zone.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/screens/zones.rs#hr_zone_index
  - says: Max HR is taken from the activity's own zones, then a file's or a connector's figure, then the sport settings, then the default.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/screens/zones.rs#max_hr_for
  - says: The time in each heart-rate zone is the activity's own recorded times when they add up to something, and otherwise the heart-rate stream sorted into the bands.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/screens/zones.rs#activity_hr_zones
  - says: Power zones are percentages of the activity's FTP, and the zone after the last edge is open at the top; an activity with no FTP has no power bands.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/screens/zones.rs#activity_power_zones
  - says: The shares shown are whole numbers that add up to the total.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/screens/zones.rs#activity_hr_zones
  - says: The card names where max HR came from for the activity's own zones and for the sport settings, and for the default shows a note that links to the thresholds.
    proof: src/features/activity/components/HRZonesChart.tsx#HRZonesChart
---
アクティビティの「グラフ」タブには、**{{label activity.timeInHRZones}}** と **{{label activity.timeInPowerZones}}** があります。各ゾーンについて、その範囲と、そこで過ごした時間と割合が出ます。このページでは、その範囲と時間がどこから来るかを説明します。

{{walk activity-zones}}

## 心拍ゾーン

各ゾーンは、1 分あたりの拍数の範囲で、上側の境界で表されます。境界は、次のうち、値があるものの先頭から来ます。

1. アクティビティ自身のゾーン。そのアクティビティが保存されたとおり
2. スポーツ設定にある、そのスポーツのゾーン
3. 既定値。ゾーンの上限は、最大心拍の 0.6、0.7、0.8、0.9、1.0

境界は、それが閉じるゾーンに属するので、ちょうど境界にある値は、下のゾーンに入ります。最上位の境界より上の値は、最上位のゾーンに入ります。正の数でない値は、どのゾーンにも入りません。

### どの最大心拍か

既定のゾーンには最大心拍が必要で、カードはどれを使ったかを示します。Veloq は、持っているもののうち、次の順で最初のものを採用します。

1. アクティビティ自身のゾーンの最上位の境界
2. ファイルやコネクターからの数値
3. そのスポーツのスポーツ設定にある最大心拍
4. フォールバックの {{fact zones.defaultMaxHr}} bpm

ヘッダーには、1 つ目と 3 つ目について **{{label activity.zoneMaxFromActivity}}** か **{{label activity.zoneMaxFromSettings}}** と出ます。フォールバックを使ったときは、カードが「{{label activity.zoneMaxDefault}}」と伝え、しきい値設定へのリンクを出します。{{label activity.zoneMaxDefaultHint}} からです。

### 各ゾーンの時間

アクティビティ自身が各ゾーンの時間を持っていて、その合計がゼロでなければ、カードに出るのはそれです。そうでなければ、Veloq は心拍のストリームを帯に振り分け、各値を、それが続いた時間として数えます。割合は整数で、合計が全体と一致します。

## パワーゾーン

パワーゾーンは、アクティビティの FTP に対する割合です。ゾーンの上側の境界は、その割合として保存され、最後の境界のあとのゾーンには上限がありません。時間はアクティビティ自身のもので、ゾーンごとに 1 つです。FTP のないアクティビティには、パワーの帯がありません。割合を取る基準がないからです。
