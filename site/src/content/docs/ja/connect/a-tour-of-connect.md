---
title: Connect のご案内
description: Connect ページの枠組み、中に入っているページ、スマホにはできないこと、スマホでしかできないこと。
sidebar:
  order: 3
translatedFrom: e7b334b6e7a66e6e94c3c5b063193a0b09a239fe
claims:
  - says: The sidebar groups the pages as Training, Analysis and Strength, with Library and Settings at the foot.
    proof: web/connect/pages.ts
  - says: Every page, filter and selection has its own address, so Back, bookmarks and copied links work.
    proof: web/connect/router.ts
  - says: Saved views are kept on the phone, so every linked browser sees them.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/saved_views.rs
  - says: The page keeps a copy that anyone who can use that browser can read, and draws pages it already holds without the phone, dated as of the last sync.
    proof: web/connect/copy.ts
  - says: Every edit offers undo in a toast.
    proof: web/connect/ui/Toast.tsx
  - says: Maps, Summary card, Notifications and Backup show on the computer and do not change there.
    proof: web/connect/settings.ts
  - says: Each chart can be viewed as a table, saved as a CSV or saved as an image.
    proof: web/connect/charts/ChartToolbar.tsx
---

Connect は、ワイド画面で見る Veloq です。スマホにあるライブラリを読み込んで表示します。このページはその地図です。まだなら、先に[コンピューターをリンクする](../linking-a-computer/)を済ませてください。

{{walk connect-frame}}

## 画面の枠組み

左側にはサイドバーがあり、グループに分かれています。**トレーニング**には Activities、Calendar、Map、Routes、Sections が入っています。**分析**には Fitness、Volume、Curves、Zones、Periods、Explore、Insights が入っています。**筋トレ**には Strength、Exercises、Workouts が入っています。Library と Settings は一番下にあります。Live session は、スマホが記録中のときだけ上部バーに表示されます。

上部には、検索、接続チップ、アカウントメニューが並びます。アカウントメニューでは、言語、テーマ、文字サイズ、コピーのスイッチ、そして 1 キーのショートカットをオフにするスイッチを使えます。`Ctrl K`(Mac では `⌘ K`)でコマンドパレット、`?` でキー一覧が開きます。各ページにも短いキーがあり、[キーボードショートカット](../advanced/keyboard-shortcuts/)に載っています。

ページ、フィルター、選択はすべてアドレスに入っています。そのため「戻る」が効きますし、ブックマークすれば同じ絞り込みのテーブルに戻れます。コピーしたリンクは、リンク済みの別のブラウザーでも同じ表示で開きます。

## ワイド画面でできること

- **Activities** は、すべてをまとめた 1 つのテーブルです。競技、距離、時間などで絞り込めて、列は選んだりサイズを変えたりできます。合計も出ますし、ラベルごとのグループ化もできます。行を選べば、比較、ラベル付け、ヒートマップから外す、書き出す、といった操作ができます。
- **Compare** は、2 つ以上のアクティビティ、セクション、種目を同じ軸の上に重ねます。
- **Fitness、Volume、Curves、Zones、Periods** は、日付の範囲を指定して、スマホより大きく描きます。Periods は 2 つの範囲を並べて見せます。
- **Explore** は、どの数値も別のどの数値に対してもプロットして、直線を当てはめます。やり方は[分析ページ](../advanced/the-analysis-pages/)にあります。
- **Sections** と **Routes** には、一覧と編集があります。セクションのページは履歴を {{label connectPage.sections.history}} タブにまとめ、ルートのページも末尾に自分の履歴を持っていて、1 ページずつ読み込みます。なくなったセクションでも履歴は見られ、アクティビティの変更リンクは、そのエントリーで履歴を開きます。[検出ラボ](../advanced/the-detection-lab/)では、セクションの設定を地図の上で試してから、残すかどうかを決められます。
- **Workouts** では、保存する筋トレのワークアウトをキーボードで組み立てられます。

保存したビューはスマホに保存されるので、リンク済みのどのブラウザーからも見えます。

## ファイルとしてのグラフと表

グラフにはそれぞれメニューがあり、表として見る、CSV を保存する、画像を保存する、のどれかを選べます。表では、見えている列が保存されます。

## 変更するとき

ここで行った編集は、スマホ上で行われます。元に戻せる変更なら、トーストに元に戻すボタンが出ます。`Ctrl Z` で直前の変更を取り消せます。変更にはスマホが必要です。Veloq が開いていて目の前にない場合は、ページがそう伝えて待ちます。読むだけなら、スマホなしでも使えます。

## バックグラウンドジョブ

Library には、スマホが動かすすべてのジョブがグループごとに並びます。各行には、ジョブの状態、待っているもの、前回の実行が出ます。編集の権限つきでリンクしたパソコンでは、スマホがそのジョブに出すボタン（一時停止、今すぐ実行など）も使えます。バックアップやセクションの実行を取り消すときは、スマホと同じように先に確認します。読み取り専用でリンクしたパソコンには、一覧だけが出て、ボタンはありません。

## スマホにだけあるもの

一部の設定は、ここでは読むだけで、変更はスマホで行います。地図、サマリーカード、通知がそうで、バックアップのページは状況を表示するだけです。センサー、記録、アカウント、バックアップと復元、キャッシュの消去は、スマホでしかできません。アクティビティを 1 件だけ削除する方法は、ここにもスマホにもありません(デバッグパネルは別です)。使えるのは、ヒートマップから外す、ルートから除く、ライブラリ全体を削除する、の 3 つです。

## スマホなしで使う

コピーをオンにしておくと、すでに保持しているページは、スマホなしでも開けます。その場合は **As of** と時刻が表示されます。保持していないページには、スマホが必要だと表示されます。コピーのオフにする方法は、[コンピューターをリンクする](../linking-a-computer/)にあります。
