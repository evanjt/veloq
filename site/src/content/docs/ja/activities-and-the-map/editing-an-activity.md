---
title: アクティビティを編集する
description: 名前、スポーツ、努力度の変更、ラベルの追加、エクスポート、ヒートマップから隠すこと、そして端末の中に残るもの。
sidebar:
  order: 6
translatedFrom: f172cea0b198402b0cb215bc0fb1505812fb0bcc
claims:
  - says: Edit details changes the name, sport, description and effort, and the changes stay on the phone and are never sent to the source.
    proof: src/features/activity/lib/activityEdit.ts
  - says: The edit sheet shows the day the activity was last edited, and lists each edit with what it was and who made it.
    proof: src/features/activity/screens/ActivityEditSheet.tsx
  - says: A name takes up to 200 characters and a description up to 10,000.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/activity/edits.rs
  - says: A label takes up to 40 characters, an activity carries up to 20, and case does not matter.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/activity/labels.rs
  - says: GPX needs a track, FIT needs a track, recorded samples or strength sets, and JSON and CSV need strength sets.
    proof: src/features/activity/lib/activityExportAvailability.ts
  - says: Hiding an activity from the heatmap leaves it in lists, totals and sections.
    proof: src/features/activity/components/ActivityOverflowMenu.tsx
  - says: There is no way to delete a single activity on the phone outside Debug mode.
    proof: src/features/activity/components/ActivityOverflowMenu.tsx
---

ここでの操作はすべて、アクティビティの**その他のオプション**メニューから始まります。メニューには、編集、ラベル、エクスポート、セクションの作成、ヒートマップから隠す、そして intervals.icu が名前を付けたアクティビティなら intervals.icu へのリンクが入っています。

{{walk activity-more-options}}

## 詳細を編集する

名前、スポーツ、説明、努力度（1 から 10）を変えられます。名前は 200 文字まで、説明は 10,000 文字までです。

変更はこの端末の中に残ります。同期しても消えませんし、元のソースへ送り返されることもありません。元のソースと同じままにした項目は、これからもソースに追従します。だから、触っていない名前なら intervals.icu 側で付け替えても、このアクティビティに届きます。**元に戻す**で、あなたの編集を取り消せます。

シートには、アクティビティを最後に変えた日が出ます。組になったリフトのセットが決めたスポーツには**ペアリングによる設定**と印が付くので、あなたが選んだのではないと分かります。フォームの下の**変更**には、編集が 1 件ずつ、内容と誰が行ったか（あなた、リンクしたパソコン、ペアリングのどれか）とともに並びます。

{{walk activity-edit}}

## ラベル

ラベルは、自分で入力するか、ライブラリにすでにあるものから選びます。ラベルはあなた専用で、この端末の中にあり、フィードのフィルターではチップとして並びます。1 つのラベルは 40 文字まで、1 つのアクティビティには 20 個までで、大文字と小文字は区別しません。intervals.icu のタグはラベルとして取り込まれません。

{{walk activity-labels}}

ライブラリ全体でラベルの名前を変えたり削除したりできるのは、パソコンから開くページの Veloq Connect だけです。[Connect](../../connect/) をご覧ください。

## エクスポート

アクティビティは次の形式で保存できます。

| 形式 | 必要なもの |
|---|---|
| GPX | トラック |
| FIT | トラック、記録されたサンプル、またはストレングスのセット |
| JSON、CSV | ストレングスのセット |

そのアクティビティで作れない形式はグレーになり、横に理由が出ます。

{{walk activity-export}}

## セクションを作る

**セクションを作成**を使うと、そのアクティビティが地図に載ります。セクションの始まりをタップし、終わりをタップして、保存します。[ルートとセクション](../../routes-and-sections/)をご覧ください。

## ヒートマップから隠す

アクティビティをヒートマップから隠しても、リスト、合計、セクションには残ります。光の描画から外れるだけです。設定の「マップ」に隠したものが並び、それぞれに再表示のボタンがあります。

{{walk settings-maps}}

## 削除について

アプリの中にも、リンクしたパソコンからも、アクティビティを 1 件だけ削除する方法はありません。あるのは、ヒートマップから隠すこと、ルートから外すこと、そしてライブラリ全体を削除することです。[削除](../../backup-and-privacy/deleting/)をご覧ください。
