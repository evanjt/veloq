---
title: Scorciatoie da tastiera
description: Ogni tasto a cui risponde la pagina Connect, dove funziona e come spegnere quelli a tasto singolo.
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

La pagina Connect risponde alla tastiera ovunque. Premi **?** per elencare i tasti che funzionano nella pagina in cui sei.

I tasti che digitano un carattere non si mettono in mezzo a un campo: non fanno nulla mentre scrivi in uno, e nulla con Control, Command o Alt premuti. Quelli che usano Control o Command funzionano sempre.

## Ovunque

| Tasti | Cosa fanno |
|---|---|
| `Ctrl K`, `⌘ K` | {{label connectPage.keys.palette}} |
| `/` | {{label connectPage.keys.search}} |
| `?` | {{label connectPage.keys.list}} |
| `Ctrl Z` | {{label connectPage.keys.undo}}. Ogni modifica offre il suo annulla, e il tasto annulla la più recente |
| `Ctrl S` | {{label connectPage.keys.saveView}} |
| `+`, `-` | Ingrandisce e rimpicciolisce un grafico |

## Andare a una pagina

Una cifra porta a una pagina. Una sequenza è `g` e poi una lettera, e la lettera deve arrivare entro {{fact link.chordSeconds}} secondo.

| Pagina | Cifra | Sequenza |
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

## Su una selezione

Con delle uscite selezionate in una tabella:

| Tasto | Cosa fa |
|---|---|
| `c` | {{label connectPage.keys.selectionCompare}} |
| `h` | {{label connectPage.keys.selectionHide}} |
| `H` | {{label connectPage.keys.selectionShow}} |
| `l` | {{label connectPage.keys.selectionLabel}} |
| `r` | {{label connectPage.keys.selectionFetchAgain}} |
| `x` | {{label connectPage.keys.selectionGpx}} |
| `X` | {{label connectPage.keys.selectionFit}} |

## Spegnere le scorciatoie a tasto singolo

**{{label connectPage.settings.browser.shortcuts}}** è un interruttore nelle impostazioni della pagina per questo browser, e nel menu dell'account. Spento, nessun tasto che digita un carattere risponde, e nessuno è elencato. I tasti con Control o Command restano. La scelta è conservata solo in questo browser e non arriva mai al telefono.
