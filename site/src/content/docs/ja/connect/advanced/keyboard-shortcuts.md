---
title: キーボードショートカット
description: Connect ページが反応するすべてのキー、それが使える場所、1 キーのショートカットをオフにする方法。
sidebar:
  order: 5
translatedFrom: f38f6d3d1f74e2d7f2fe38c3d52781705a7e69d9
claims:
  - says: The digit keys and the g chords open the sidebar's pages, and a chord's second key must follow within a set time.
    proof: web/connect/palette.ts#CHORD_WINDOW_MS
  - says: Each page has a digit, a g chord, or both, and Recordings is reached by chord only.
    proof: web/connect/pages.ts#CHORD_ONLY
  - says: The command palette opens on Control K, or Command K on a Mac, and stays on with the single-key shortcuts off.
    proof: web/connect/App.tsx
  - says: Slash opens the search and a question mark opens the list of keys, and both are single-key shortcuts.
    proof: web/connect/App.tsx
  - says: Control Z takes back the newest change while its undo is on offer.
    proof: web/connect/ui/Toast.tsx
  - says: Control S saves the current view.
    proof: web/connect/ViewsControl.tsx
  - says: Plus and minus zoom a chart.
    proof: web/connect/charts/useChartKeys.ts
  - says: A selection answers to c for compare, h and H to hide from and show on the heatmap, l to label, r to fetch again, x for GPX and X for FIT.
    proof: web/connect/selectionActions.ts#SELECTION_KEYS
  - says: With the single-key shortcuts off, nothing that types a character is listed or answers.
    proof: web/connect/keySheet.ts
  - says: The choice of single-key shortcuts is kept in the browser only and never reaches the phone.
    proof: src/i18n/locales/en-GB.json#shortcuts
---
Connect ページは、どこでもキーボードに反応します。**?** を押すと、今いるページで使えるキーが一覧で出ます。

文字を入力するキーは入力欄の邪魔をしません。入力欄に打ち込んでいるあいだと、Control、Command、Alt を押しているあいだは何も起きません。Control や Command を使うキーは、常に動きます。

## どこでも

| キー | 動作 |
|---|---|
| `Ctrl K`、`⌘ K` | {{label connectPage.keys.palette}} |
| `/` | {{label connectPage.keys.search}} |
| `?` | {{label connectPage.keys.list}} |
| `Ctrl Z` | {{label connectPage.keys.undo}}。編集のたびに元に戻す操作が用意され、このキーは最新のものを取り消します |
| `Ctrl S` | {{label connectPage.keys.saveView}} |
| `+`、`-` | グラフを拡大、縮小 |

## ページに移動する

数字キーでページに移動します。コードは `g` に続けて文字を押す形で、文字は {{fact link.chordSeconds}} 秒以内に続けてください。

| ページ | 数字 | コード |
|---|---|---|
| アクティビティ | `1` | `g f` |
| カレンダー | `2` | `g l` |
| マップ | `3` | `g m` |
| ルート | `4` | `g r` |
| セクション | `5` | `g s` |
| フィットネス | `6` | `g t` |
| ボリューム | `7` | `g v` |
| カーブ | `8` | `g u` |
| ゾーン | `9` | `g z` |
| 期間 | `0` | `g p` |
| エクスプロア | | `g e` |
| インサイト | | `g i` |
| 筋トレ | | `g x` |
| エクササイズ | | `g y` |
| ワークアウト | | `g w` |
| ライブラリ | | `g b` |
| 設定 | | `g c` |
| 記録 | | `g d` |

## 選択したものに対して

表でアクティビティを選んでいるとき:

| キー | 動作 |
|---|---|
| `c` | {{label connectPage.keys.selectionCompare}} |
| `h` | {{label connectPage.keys.selectionHide}} |
| `H` | {{label connectPage.keys.selectionShow}} |
| `l` | {{label connectPage.keys.selectionLabel}} |
| `r` | {{label connectPage.keys.selectionFetchAgain}} |
| `x` | {{label connectPage.keys.selectionGpx}} |
| `X` | {{label connectPage.keys.selectionFit}} |

## 1 キーのショートカットをオフにする

**{{label connectPage.settings.browser.shortcuts}}** は、このブラウザー用のスイッチで、ページの設定とアカウントメニューにあります。オフにすると、文字を入力するキーはどれも反応せず、一覧にも出ません。Control や Command を使うキーは残ります。この設定はこのブラウザーにだけ保存され、スマホには届きません。
