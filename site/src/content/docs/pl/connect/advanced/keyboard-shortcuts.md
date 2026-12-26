---
title: "Skróty klawiszowe"
description: "Każdy klawisz, na który odpowiada strona Connect, gdzie działa i jak wyłączyć te jednoklawiszowe."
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

Strona Connect odpowiada na klawiaturę wszędzie. Naciśnij **?**, żeby wypisać klawisze, które działają na stronie, na której jesteś.

Klawisze, które wpisują znak, nie wchodzą w drogę polu: nic nie robią, gdy w nim piszesz, ani z wciśniętym Control, Command czy Alt. Te z Control lub Command działają zawsze.

## Wszędzie

| Klawisze | Co robią |
|---|---|
| `Ctrl K`, `⌘ K` | {{label connectPage.keys.palette}} |
| `/` | {{label connectPage.keys.search}} |
| `?` | {{label connectPage.keys.list}} |
| `Ctrl Z` | {{label connectPage.keys.undo}}. Każda edycja oferuje cofnięcie, a ten klawisz cofa najnowszą |
| `Ctrl S` | {{label connectPage.keys.saveView}} |
| `+`, `-` | Przybliżają i oddalają wykres |

## Przejście na stronę

Cyfra przechodzi na stronę. Akord to `g`, a potem litera, i litera musi paść w ciągu {{fact link.chordSeconds}} sekundy.

| Strona | Cyfra | Akord |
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

## Na zaznaczeniu

Gdy w tabeli zaznaczysz aktywności:

| Klawisz | Co robi |
|---|---|
| `c` | {{label connectPage.keys.selectionCompare}} |
| `h` | {{label connectPage.keys.selectionHide}} |
| `H` | {{label connectPage.keys.selectionShow}} |
| `l` | {{label connectPage.keys.selectionLabel}} |
| `r` | {{label connectPage.keys.selectionFetchAgain}} |
| `x` | {{label connectPage.keys.selectionGpx}} |
| `X` | {{label connectPage.keys.selectionFit}} |

## Wyłączanie skrótów jednoklawiszowych

**{{label connectPage.settings.browser.shortcuts}}** to przełącznik w ustawieniach strony dla tej przeglądarki i w menu konta. Gdy jest wyłączony, żaden klawisz wpisujący znak nie odpowiada i żaden nie jest wypisany. Klawisze z Control lub Command zostają. Wybór jest trzymany tylko w tej przeglądarce i nigdy nie trafia do telefonu.
