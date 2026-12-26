---
title: 0.4 から来た方へ
description: 0.4 から更新すると何が変わり、何は今までどおりで、それぞれがどこで説明されているか。
sidebar:
  order: 5
translatedFrom: 894dec1863f8e9c536f023bb52b8a2d57f840e43
claims:
  - says: Removing a source keeps the data it brought into the library.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/library/sources.rs
  - says: Form reads as absolute, as a percent of fitness, or on Auto, which follows the intervals.icu profile.
    proof: src/app/display-settings.tsx
---

更新しても、スマホのライブラリはそのまま残ります。intervals.icu も今までどおり動きます。以下は、知っておきたい変更点です。

## 新しいもの

- **ソースが増えました。** Garmin、Apple Health または Health Connect、自分のファイルを、intervals.icu と並べて使えます。それぞれがどうライブラリを満たすかは[ソース](../../sources/)にあります。外しても、取り込んだものは残ります。
- **どのソースを優先するか。** 2 つのソースが同じ数値を持っているとき、ウェルネスの順序がどちらを使うかを決めます。ルールは[どの数値が優先されるか](../../sources/advanced/which-figure-wins/)で説明しています。
- **フォームをフィットネスに対する割合で表示。** **{{label settings.display}}** の **{{label settings.formDisplay}}** をパーセントにするか、自動のままにして intervals.icu に合わせます。数値の意味は[フィットネス、疲労、フォーム](../../fitness/fitness-fatigue-and-form/)で説明しています。
- **バックアップはリカバリーキーを待ちます。** 一度キーを保存すれば、毎日のバックアップが続きます。やり方は[リカバリーキー](../../backup-and-privacy/recovery-key/)にあります。

{{walk settings-display}}

## 変わったこと

- 獲得標高は、デバイスが記録したものだけから取られます。プロファイル、勾配、登りのベストの読み取りが変わることがあります。
- 通過回数は最初に開いたときに数え直され、次に検出が走るときにセクションが動くことがあります。
- いくつかの数値は計算方法が変わりました。閾値ペース、平均速度、最上位のパワーゾーン、直近の期間です。

## なくなったもの

- すべてのアクティビティの GPX または GeoJSON エクスポート。
- アクティビティの「一致をスキャン」。
