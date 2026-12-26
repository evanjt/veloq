---
title: しきい値とゾーン
description: Veloq がアクティビティを判断するときの FTP、心拍、ペース、それぞれの出どころ、ゾーン境界の位置。
sidebar:
  order: 4
translatedFrom: dd31a0905cee8788e40d40344ee4ecfa5ad7a8fc
claims:
  - says: A threshold is read for the day of the activity.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/fitness/sport_settings.rs#thresholds_for
  - says: The library's sources are tried in order, then the newest wellness day for resting heart rate and weight. A figure none of them gives is blank, never estimated.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/fitness/sport_settings.rs#thresholds_for
  - says: The default source order is intervals.icu, Garmin, files, the phone, Health Connect and Apple Health, and your wellness connector order comes first when you set one.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/wellness_order.rs#threshold_order
  - says: An activity's heart rate zones fall back to an assumed maximum when no source carries one.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/screens/zones.rs#DEFAULT_MAX_HR
  - says: Zone edges are the sport settings', else the defaults.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/fitness/zone_settings.rs#zone_bounds
  - says: The default power zones are percentages of FTP, with an open top zone.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/fitness/zone_settings.rs#DEFAULT_POWER_ZONE_PERCENTS
  - says: The default pace zones are percentages of threshold speed, with an open top zone.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/fitness/zone_settings.rs#DEFAULT_PACE_ZONE_PERCENTS
  - says: The default heart rate zones are fractions of maximum heart rate.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/screens/zones.rs#DEFAULT_HR_ZONE_UPPER_FRACTIONS
---
Veloq は、アクティビティをしきい値に照らして判断します。パワーなら FTP、心拍ならしきい値心拍と最大心拍、ペースならしきい値ペースです。このページでは、どの数値を使うか、そしてそこからゾーンをどう切るかを説明します。

数値は、あなたのソースから来ます。設定の {{label settings.groupCollects}} にある **{{label thresholds.title}}** で見られます。画面は読み取り専用です。値を変えるには、そのソースで変えてください。

{{walk settings-thresholds}}

## どの数値が使われるか

数値は、今日ではなく、アクティビティの日について読まれます。1 つのアクティビティの 1 つの数値について、Veloq は次のうち、値があるものの先頭を採用します。

1. ライブラリのソースを順に。既定の順は、intervals.icu、Garmin、インポートしたファイル、スマホ、Health Connect、Apple ヘルスケアです。ウェルネスのコネクターの順を設定していれば、[それが先に来ます](../../../sources/advanced/which-figure-wins/)。
2. 安静時心拍数と体重では、最新のウェルネスの日。

intervals.icu は、あなたの FTP、しきい値心拍、最大心拍を、採点したアクティビティの日付で記録します。2 つのあいだの日には、その日以前で新しいほうの数値を返します。最新のものより後は、スポーツ設定を返します。最初のものより前の日は、その日までに別のソースが出した数値が先に答えるので、Garmin やファイルの古いアクティビティは、今日の FTP ではなく、そのときの FTP で判断されます。

どれにも値がなければ、数値は空欄です。Veloq はアクティビティからしきい値を推定しないので、どのソースも出さない数値が補われることはありません。

どこからも最大心拍が得られないアクティビティの心拍ゾーンは、{{fact thresholds.assumedMaxHr}} bpm を仮定し、カードにその旨が出ます。

### 各値の表示場所

画面の各行には、値と、答えたソースが出ます。複数のソースが値を出しているときは、先頭のものの隣に、ほかが並びます。どのソースも出さない数値は、値が出ません。

## ゾーン

ゾーンの境界は、intervals.icu のスポーツ設定から来ます。設定がなければ、次の既定値です。

| ゾーン | 上側の境界 | 基準 |
| --- | --- | --- |
| パワー | {{fact zones.power}}、その先は上限なし | FTP |
| 心拍 | {{fact zones.heartRate}} | 最大心拍 |
| ペース | {{fact zones.pace}}、その先は上限なし | しきい値スピード |
