---
title: Keyboard shortcuts
description: Every key the Connect page answers to, where it works, and how to switch the single-key ones off.
sidebar:
  order: 5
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

The Connect page answers to the keyboard everywhere. Press **?** to list the keys that work on the page you are on.

Keys that type a character stay out of the way of a field: they do nothing while you type in one, and nothing with Control, Command or Alt held. The ones that use Control or Command always work.

## Everywhere

| Keys | What they do |
|---|---|
| `Ctrl K`, `⌘ K` | {{label connectPage.keys.palette}} |
| `/` | {{label connectPage.keys.search}} |
| `?` | {{label connectPage.keys.list}} |
| `Ctrl Z` | {{label connectPage.keys.undo}}. Every edit offers its undo, and the key takes back the newest |
| `Ctrl S` | {{label connectPage.keys.saveView}} |
| `+`, `-` | Zoom a chart in and out |

## Going to a page

A digit goes to a page. A chord is `g` and then a letter, and the letter must follow within {{fact link.chordSeconds}} second.

| Page | Digit | Chord |
|---|---|---|
| Activities | `1` | `g f` |
| Calendar | `2` | `g l` |
| Map | `3` | `g m` |
| Routes | `4` | `g r` |
| Sections | `5` | `g s` |
| Fitness | `6` | `g t` |
| Volume | `7` | `g v` |
| Curves | `8` | `g u` |
| Zones | `9` | `g z` |
| Periods | `0` | `g p` |
| Explore | | `g e` |
| Insights | | `g i` |
| Strength | | `g x` |
| Exercises | | `g y` |
| Workouts | | `g w` |
| Library | | `g b` |
| Settings | | `g c` |
| Recordings | | `g d` |

## On a selection

With activities selected in a table:

| Key | What it does |
|---|---|
| `c` | {{label connectPage.keys.selectionCompare}} |
| `h` | {{label connectPage.keys.selectionHide}} |
| `H` | {{label connectPage.keys.selectionShow}} |
| `l` | {{label connectPage.keys.selectionLabel}} |
| `r` | {{label connectPage.keys.selectionFetchAgain}} |
| `x` | {{label connectPage.keys.selectionGpx}} |
| `X` | {{label connectPage.keys.selectionFit}} |

## Switching the single-key shortcuts off

**{{label connectPage.settings.browser.shortcuts}}** is a switch in the page's settings for this browser, and in the account menu. Off, no key that types a character answers, and none is listed. The keys with Control or Command stay. The choice is kept in this browser only and never reaches the phone.
