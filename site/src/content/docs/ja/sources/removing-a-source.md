---
title: ソースを外す
description: 1つのソースを外すと何が止まり、何が残り、唯一何が削除されるかです。
sidebar:
  order: 6
translatedFrom: a22c3b9e0613afdae6a3437cc92ecb9dcf9d83c3
claims:
  - says: Removing a source disables its row and stamps it rather than deleting it, so adding it back is the same row, and it touches no row of any other table.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/library/sources.rs
  - says: The removal asks once, says every activity and figure it brought stays and still counts in sections, records and the heatmap, and then lists what stops, what is hidden, what is refused and how its activities are held.
    proof: src/features/settings/lib/sourceRemoval.ts#removalLines
  - says: The things that can stop are planned workouts, search, uploads, alerts, how you felt, and weather and other activity figures.
    proof: src/features/settings/lib/sourceRemoval.ts#stoppedWords
  - says: Recordings waiting to upload are refused when intervals.icu is removed.
    proof: src/features/settings/lib/sourceRemoval.ts
  - says: Removing the Garmin source deletes the Garmin key from the phone, and removing the intervals.icu OAuth source also ends Veloq's access at intervals.icu.
    proof: src/features/settings/lib/sourceRemoval.ts#withRemovalEffects
  - says: A removed source stays in the list with its activities kept, and adding it back goes through the add sheet.
    proof: src/i18n/locales/en-GB.json#removedKeeps
---

ソースはいつでも、1つずつ外せます。ライブラリはスマホの中にあるので、削除で変わるのは、これからライブラリが受け取るものであって、すでに持っているものではありません。

## 残るもの

そのソースが持ち込んだアクティビティと数値は、すべて残り、セクション、記録、ヒートマップにも引き続き数えられます。intervals.icu を外しても、アクティビティがスマホから消えることはなく、Garmin を外しても、Garmin のアクティビティは残ります。

## 確認画面で分かること

{{gallery source-detail intervals}}

ソースのページには、削除する行 **{{label sources.remove}}** があります。1回だけ確認があり、そのソースについて次のことが一覧で示されます。

- 止まるもの。予定のワークアウト、検索、アップロード、アラート、体調の記録、天気やほかのアクティビティの数値のうち、そのソースだけが出どころのもの
- 今日以降の予定のワークアウト。intervals.icu をもう一度追加するまで非表示になります。過ぎた日は、予定されていた内容が残ります
- アップロード待ちの記録。受け付けられなくなります
- 別のソースも持っているアクティビティの数と、ほかのどのソースにもなくスマホに残るアクティビティの数
- そのソースが提供したプロフィールの詳細としきい値。削除されるのはこれだけです

Garmin を外すと、キーもスマホから削除されます。キーは、Garmin 側で削除するまで Garmin では使えるままです。intervals.icu の OAuth サインインを外すと、intervals.icu での Veloq のアクセスも終了し、そのアカウントを使っているほかのスマホはサインアウトされます。終了のために intervals.icu に届かなかった場合は、Veloq がそう知らせるので、intervals.icu の設定からアクセスを削除できます。

## 追加し直す

外したソースは、削除済みの印が付いたまま一覧に残り、アクティビティも残ります。選ぶと追加のシートが開き、もう一度追加すると同じ行が再利用されます。Garmin は新しいキーが必要です。

## ヘルスのストア

Health Connect や Apple Health を外しても、そのワークアウトは残ります。一方、ヘルスのアプリでワークアウトを削除すると、あなたが手を加えていない限り、Veloq からも消えます。

ケーブルでつなぐウォッチは、追加したり外したりするソースではありません。止めるには、試験的な機能のページで **{{label experimental.usbWatch.title}}** をオフにします。取り込んだものは、ほかのファイルと同じように残ります。[ケーブルでつなぐ Garmin ウォッチ](../garmin-watch-cable/)を見てください。

各ソースで何が得られるかは、[intervals.icu](../intervals-icu/)、[Garmin](../garmin/)、[ファイル](../files-and-whole-exports/)、[Apple Health](../apple-health/)、[Health Connect](../health-connect/)を見てください。
