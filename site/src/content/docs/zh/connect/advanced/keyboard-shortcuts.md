---
title: 快捷键
description: Connect 页面响应的每个按键，在哪里有效，以及怎么关掉单键快捷键。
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

Connect 页面处处都能用键盘操作。按 **?** 可以列出当前页面上有效的按键。

会输入字符的按键不会妨碍输入框：在输入框里打字时它们什么也不做，按住 Control、Command 或 Alt 时也不起作用。带 Control 或 Command 的按键始终有效。

## 到处都能用

| 按键 | 作用 |
|---|---|
| `Ctrl K`、`⌘ K` | {{label connectPage.keys.palette}} |
| `/` | {{label connectPage.keys.search}} |
| `?` | {{label connectPage.keys.list}} |
| `Ctrl Z` | {{label connectPage.keys.undo}}。每次编辑都会提供撤销，这个键会撤销最新的一次 |
| `Ctrl S` | {{label connectPage.keys.saveView}} |
| `+`、`-` | 放大和缩小图表 |

## 前往某个页面

按一个数字就能到一个页面。组合键是 `g` 加一个字母，字母必须在 {{fact link.chordSeconds}} 秒内按下。

| 页面 | 数字 | 组合键 |
|---|---|---|
| 活动 | `1` | `g f` |
| 日历 | `2` | `g l` |
| 地图 | `3` | `g m` |
| 路线 | `4` | `g r` |
| 路段 | `5` | `g s` |
| 体能 | `6` | `g t` |
| 训练量 | `7` | `g v` |
| 曲线 | `8` | `g u` |
| 区间 | `9` | `g z` |
| 周期 | `0` | `g p` |
| 探索 | | `g e` |
| 洞察 | | `g i` |
| 力量 | | `g x` |
| 动作 | | `g y` |
| 训练 | | `g w` |
| 资料库 | | `g b` |
| 设置 | | `g c` |
| 录制 | | `g d` |

## 选中内容时

在表格里选中活动后：

| 按键 | 作用 |
|---|---|
| `c` | {{label connectPage.keys.selectionCompare}} |
| `h` | {{label connectPage.keys.selectionHide}} |
| `H` | {{label connectPage.keys.selectionShow}} |
| `l` | {{label connectPage.keys.selectionLabel}} |
| `r` | {{label connectPage.keys.selectionFetchAgain}} |
| `x` | {{label connectPage.keys.selectionGpx}} |
| `X` | {{label connectPage.keys.selectionFit}} |

## 关掉单键快捷键

**{{label connectPage.settings.browser.shortcuts}}** 是页面设置里针对这个浏览器的一个开关，账户菜单里也有。关闭后，所有会输入字符的按键都不再响应，也不会被列出。带 Control 或 Command 的按键保留。这个选择只保存在这个浏览器里，不会传到手机。
