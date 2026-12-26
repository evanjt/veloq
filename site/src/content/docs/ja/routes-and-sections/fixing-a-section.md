---
title: セクションを直す
description: 名前の変更、トリミング、マージ、オフにする方法と、それぞれがタイムにどう影響するかです。
sidebar:
  order: 4
translatedFrom: 38f29ebf0dd98d60d80d7466f86eb6b36bf12b6c
claims:
  - says: A trim must keep at least five points of the section's line.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/sections/editing.rs#trimmed_line
  - says: A merge rebuilds the kept section's passes against its own line over the activities of both sections.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/sections/merging.rs
  - says: A merge can leave out activities that never pass over the kept line, and the preview lists them before anything is written.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/sections/merging.rs#merge_preview
  - says: A section can be switched off and back on.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/sections/editing/enabled.rs
  - says: Finding sections again leaves trimmed, accepted and switched-off sections as they are.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/sections/mod.rs#is_user_defined
---

検出はほとんどのセクションを正しく見つけますが、いくつかは外れます。以下の修正はどれもあなた自身の手で行え、あなた自身の手で元に戻せます。

## 名前を変える

**{{label sections.renameTitle}}** をタップして、見て分かる名前を入力します。

{{walk section-rename}}

## トリミング

開始と終了のハンドルをドラッグして、セクションを好きな位置で切ります。トリミングでは、ラインの{{fact sections.minTrimPoints}}ポイント以上を残す必要があり、足りないと受け付けられません。トリミングしたセクションは別の区間になるので、タイムは新しいラインで計測し直されます。

{{walk section-trim}}

## マージ

実際には1本の道である2つのセクションは、1つにつなげられます。近くに似たセクションがあると、そのページにお知らせが表示されます。お知らせをタップすると **{{label sections.mergeSections}}** のシートが開きます。もう一方のセクションを選ぶと、Veloq は残すセクションを、両方のアクティビティで作り直します。

{{gallery merge-confirm candidates}}

何かを書き込む前に、マージで除かれるアクティビティがプレビューに一覧表示されます。残すラインを通っていないアクティビティです。そのアクティビティはライブラリに残りますが、そのセクションには数えられません。

## オフにする

要らないセクションはオフにでき、あとでオンに戻せます。セクションのメニューを開いて、**{{label sections.removeSection}}** を選びます。

{{walk section-switch-off}}

## 修正が残らないとき

セクションの再検出は、別の操作で、**{{label settings.reanalyzeSections}}** です。トリミングしたセクションやオフにしたセクションには手を付けません。

{{walk detection-rescan}}
