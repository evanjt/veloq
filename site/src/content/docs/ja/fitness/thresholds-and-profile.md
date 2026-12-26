---
title: しきい値とプロフィール
description: FTP、心拍数、ゾーンがどこから来るか、どの数値が採用されるか、誰も値を与えていないときに何が表示されるか。
sidebar:
  order: 7
translatedFrom: 4c595938091e3d8244fb5544c01a945bff95b278
claims:
  - says: A threshold is read for the day of the activity.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/fitness/sport_settings.rs#thresholds_for
  - says: A figure no source gives is blank, never estimated.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/fitness/sport_settings.rs#thresholds_for
  - says: Zone edges are the sport settings', else the defaults.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/fitness/zone_settings.rs#zone_bounds
  - says: The Thresholds and profile screen is a row in Settings.
    proof: src/features/settings/screens/SettingsTabScreen.tsx
  - says: An activity's time in each zone is counted against the zones cut from the thresholds.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/fitness/ride_metrics.rs#settle_zone_times
---

アクティビティは、あなたのしきい値、つまり約1時間維持できるパワー、心拍数、ペースを基準に採点されます。ざっくりでも合っていれば、負荷、ゾーン、フォームに意味が出ます。

Veloqはこれらをソースから受け取ります。Veloqで入力する必要はありません。設定の**{{label settings.groupCollects}}**にある**{{label thresholds.title}}**を開くと、各値とその出どころが見られます。トレンドの空のしきい値カードや、アクティビティの心拍ゾーンにある「最大心拍数を教えてください」というメモからも開けます。

{{walk settings-thresholds}}

ページの上にある**{{label thresholds.changes.title}}**を開くと、FTP、しきい値心拍数、最大心拍数、しきい値ペースの変更が、競技ごとにまとまり、新しい順に日付つきで並びます。変更をタップすると、その値を最初に持ったアクティビティが開きます。ダウンロードされていないアクティビティがあるときは、それ以前の変更が欠けているかもしれないと一覧に出ます。

変わった FTP、しきい値心拍数、最大心拍数で最初に採点されたアクティビティは、その **{{label activity.places.title}}** シートの **{{label activity.places.changes.scored.title}}** にそう書かれます。数字と、その前の数字が出るだけで、それ以上は何も書かれません。

## 載っているもの

- **{{label thresholds.profileHeading}}:** 名前、性別、生年月日、体重、安静時心拍数。
- **フィットネスと疲労の日々。** intervals.icuに記録がある場合はそこから。[フィットネス、疲労、フォームの読み方](../fitness-fatigue-and-form/)で、その意味を説明しています。
- **サイクリング、ランニング、スイムでは:** FTP、しきい値心拍数、最大心拍数、しきい値ペース。
- パワー、心拍数、ペースの**ゾーンの境界**。

各行には値があり、その下に出どころの行があります。たとえば{{label thresholds.profileSource.intervals}}です。別のソースも同じ値を持っている場合は、最初の値の横に並べて表示されます。

## 値を変える

値は、intervals.icuやGarminなど、その出どころで変えてください。Veloqは次の同期で新しい値を読み込みます。

## どの値が採用されるか

ある日のアクティビティについて、Veloqは次のうち、最初に見つかったものを採用します。

1. ソースの順番どおり: intervals.icu、Garmin、アクティビティファイル、スマートフォン、Health Connect、Apple Health。順番の変え方は[どの数値が優先されるか](../../sources/advanced/which-figure-wins/)にあります。
2. 安静時心拍数と体重は、最も新しいウェルネスの日。

## 誰も値を与えていないとき

どれもなければ、その値は空欄です。Veloqはアクティビティからしきい値を推定しません。数値のない行には、値も出どころの行も表示されません。

しきい値が実際にもたらすのは、ゾーンごとの時間です。アクティビティの各ゾーンでの時間は、しきい値から切り出したゾーンを基準に数えられます。負荷はしきい値からは来ません。負荷はintervals.icuのものなので、intervals.icuにないアクティビティには、推測した負荷ではなく、負荷が表示されません。

## ゾーン

ゾーンは、初期設定ではしきい値から切り出されます。パワーはFTP、心拍数は最大心拍数、ペースはしきい値ペースが基準です。ゾーンの境界は、intervals.icuの競技設定から取られます。設定がなければ、Veloqの初期値を使います。intervals.icuのゾーンをすでに持っているアクティビティは、それをそのまま保ちます。

初期の境界と優先順位の全体は、[しきい値とゾーン](../advanced/thresholds-and-zones/)にあります。
