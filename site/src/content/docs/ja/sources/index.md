---
title: ソース
description: アクティビティと毎日の数値がどこから来るのか、そして 2 つのソースが同じものを持っているとき Veloq がどうするか。
sidebar:
  order: 2
translatedFrom: 968a4fe401296a078d1defea682961795825cfc0
claims:
  - says: A library is filled from intervals.icu, a Garmin key, imported files, activities recorded on the phone, Health Connect and Apple Health, and removing a source keeps what it brought.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/library/sources.rs
---

Veloq はライブラリをスマホの中に持っています。それを満たすものを**ソース**と呼びます。intervals.icu のアカウント、Garmin のキー、取り込んだアクティビティのファイル、スマホで記録したアクティビティ、ケーブルでつないだウォッチ、スマホ自体のヘルスストアのどれかです。同時にいくつでも使えます。

ソースは、アカウントページの **{{label sources.title}}** に一覧で出ます。そこの **{{label feed.emptyLibrary.addSource}}** で別のソースを追加できます。ソースを選ぶと、そのソース専用のページが開きます。

{{gallery sources-screen held}}

## 各ソース

- [ファイルとアカウント全体のエクスポート](files-and-whole-exports/)
- [intervals.icu](intervals-icu/)
- [Garmin](garmin/)
- [ケーブルでつなぐ Garmin ウォッチ](garmin-watch-cable/)
- [Apple Health](apple-health/)
- [Health Connect](health-connect/)
- [ソースを外す](removing-a-source/)

## くわしく

どの数値が優先されるか、各ソースがどうデータを取り込むかを知りたいときのページです。

- [どの数値が優先されるか](advanced/which-figure-wins/)(ウェルネスのソースの優先順位も載っています)
- [同期のしくみ](advanced/how-sync-works/)
- [intervals.icu なしでできること](advanced/without-intervals-icu/)
