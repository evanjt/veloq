---
title: ファイルとアカウント全体のエクスポート
description: アクティビティのファイル、フォルダ、アーカイブ、アカウント全体のエクスポートを Veloq に取り込む方法と、スキップされるもの。
sidebar:
  order: 1
translatedFrom: 5e586a16e1b3ce2e1c975c3f46b2c30e60c43704
claims:
  - says: Import takes FIT, GPX and TCX files, each also gzipped, and skips files already in the library.
    proof: modules/veloqrs/rust/veloq-import/src/walk.rs
  - says: One pick takes files and archives together, and the picker, a file shared into the app, and Connect all offer what the import reads from the same table.
    proof: src/shared/native/readable.ts
  - says: The import screen is reached from Settings, under the group that keeps your data, and says files already in the library are skipped.
    proof: src/features/settings/components/ImportCollection.tsx
  - says: The screen has a guide to getting a whole history, with a row per service, from an account export that holds activities and any wellness days in one file, which arrives as a zip to save on the phone and choose.
    proof: src/i18n/locales/en-GB.json#guideZip
  - says: Several zips can be chosen at once.
    proof: src/i18n/locales/en-GB.json#guideZip
  - says: A library of imported files has no account, no credential and no connector.
    proof: src/shared/app/source/index.ts#files
---

ファイルは、アカウントが要らない唯一のソースです。すでに手元にあるものを持ち込めば、Veloq がそれを読んでスマホのライブラリに入れます。

## 読み込めるもの

**{{label importCollection.chooseFiles}}** は、FIT、GPX、TCX のファイル(それぞれ gzip 圧縮も可)とそのアーカイブを、1 回の選択でまとめて取り込みます。**{{label importCollection.chooseFolder}}** はフォルダごと取り込みます。ライブラリにすでにあるファイルはスキップされるので、同じフォルダをもう一度選んでも、新しいものだけが追加されます。

{{walk settings-import}}

この画面は設定の **{{label settings.groupKeeps}}** グループにあり、**{{label importCollection.title}}** として開きます。ほかのアプリから Veloq に共有されたファイルや、Veloq で開いたファイルも、同じ流れで取り込まれます。 ケーブルでつないだ Garmin ウォッチからコピーしたファイルも、同じ流れです。[ケーブルでつなぐ Garmin ウォッチ](../garmin-watch-cable/)を見てください。

## アカウント全体のエクスポート

アカウント型サービスのエクスポートには、アクティビティと、場合によっては毎日のウェルネスが 1 つのファイルに入っています。サービスのプライバシーまたはデータのページから申請してください。メールで zip が届くので、zip をスマホに保存してから、ここで選びます。複数の zip を一度に選べます。同じ画面の **{{label importCollection.guideTitle}}** には、サービスごとに **{{label importCollection.guideActivitiesTitle}}** と **{{label importCollection.guideDeviceTitle}}** の行があり、申請先が分かります。

何かを保存する前に、画面には見つかったものが表示されます。新規のアクティビティの数、すでにあるものと一致して足りない部分だけを補うものの数、読めなかったものです。

## できないこと

ファイルから入るのは、アクティビティと、エクスポートに含まれていればウェルネスです。カレンダー、フィットネスの数値、アラートは入りません。取り込みのあとは、ライブラリに何も流れ込まないからです。2 つのソースが同じ数値を持っているときの優先順位は[どの数値が優先されるか](../advanced/which-figure-wins/)に、ファイルの読み方は [Veloq が読み書きするファイル](../../data/advanced/file-formats/)にあります。
