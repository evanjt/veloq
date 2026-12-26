---
title: "Sneltoetsen"
description: "Elke toets waar de Connect-pagina op reageert, waar hij werkt en hoe je de enkele-toetssneltoetsen uitzet."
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

De Connect-pagina reageert overal op het toetsenbord. Druk op **?** voor de toetsen die werken op de pagina waar je bent.

Toetsen die een teken typen blijven uit de weg van een veld: ze doen niets zolang je in een veld typt, en niets met Control, Command of Alt ingedrukt. De toetsen met Control of Command werken altijd.

## Overal

| Toetsen | Wat ze doen |
|---|---|
| `Ctrl K`, `⌘ K` | {{label connectPage.keys.palette}} |
| `/` | {{label connectPage.keys.search}} |
| `?` | {{label connectPage.keys.list}} |
| `Ctrl Z` | {{label connectPage.keys.undo}}. Elke wijziging biedt een ongedaanmaking aan, en de toets neemt de nieuwste terug |
| `Ctrl S` | {{label connectPage.keys.saveView}} |
| `+`, `-` | Een grafiek in- en uitzoomen |

## Naar een pagina gaan

Een cijfer brengt je naar een pagina. Een chord is `g` en dan een letter, en de letter moet binnen {{fact link.chordSeconds}} seconde volgen.

| Pagina | Cijfer | Chord |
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

## Bij een selectie

Met activiteiten geselecteerd in een tabel:

| Toets | Wat hij doet |
|---|---|
| `c` | {{label connectPage.keys.selectionCompare}} |
| `h` | {{label connectPage.keys.selectionHide}} |
| `H` | {{label connectPage.keys.selectionShow}} |
| `l` | {{label connectPage.keys.selectionLabel}} |
| `r` | {{label connectPage.keys.selectionFetchAgain}} |
| `x` | {{label connectPage.keys.selectionGpx}} |
| `X` | {{label connectPage.keys.selectionFit}} |

## De enkele-toetssneltoetsen uitzetten

**{{label connectPage.settings.browser.shortcuts}}** is een schakelaar in de instellingen van de pagina voor deze browser, en in het accountmenu. Staat hij uit, dan reageert geen enkele toets die een teken typt en wordt er ook geen vermeld. De toetsen met Control of Command blijven. De keuze wordt alleen in deze browser bewaard en bereikt de telefoon nooit.
