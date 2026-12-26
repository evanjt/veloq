---
title: Tastaturgenveje
description: Hver tast, Connect-siden reagerer på, hvor den virker, og hvordan du slår dem med én tast fra.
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

Connect-siden reagerer på tastaturet overalt. Tryk på **?** for at se de taster, der virker på den side, du er på.

Taster, der skriver et tegn, holder sig af vejen for et felt: de gør ingenting, mens du skriver i et, og ingenting med Control, Command eller Alt holdt nede. De, der bruger Control eller Command, virker altid.

## Overalt

| Taster | Hvad de gør |
|---|---|
| `Ctrl K`, `⌘ K` | {{label connectPage.keys.palette}} |
| `/` | {{label connectPage.keys.search}} |
| `?` | {{label connectPage.keys.list}} |
| `Ctrl Z` | {{label connectPage.keys.undo}}. Hver redigering tilbyder sin fortryd, og tasten tager den nyeste tilbage |
| `Ctrl S` | {{label connectPage.keys.saveView}} |
| `+`, `-` | Zoom et diagram ind og ud |

## At gå til en side

Et ciffer går til en side. Et akkord er `g` og så et bogstav, og bogstavet skal følge inden for {{fact link.chordSeconds}} sekund.

| Side | Ciffer | Akkord |
|---|---|---|
| Aktiviteter | `1` | `g f` |
| Kalender | `2` | `g l` |
| Kort | `3` | `g m` |
| Ruter | `4` | `g r` |
| Strækninger | `5` | `g s` |
| Kondition | `6` | `g t` |
| Volumen | `7` | `g v` |
| Kurver | `8` | `g u` |
| Zoner | `9` | `g z` |
| Perioder | `0` | `g p` |
| Udforsk | | `g e` |
| Indsigter | | `g i` |
| Styrke | | `g x` |
| Øvelser | | `g y` |
| Træningspas | | `g w` |
| Bibliotek | | `g b` |
| Indstillinger | | `g c` |
| Optagelser | | `g d` |

## På en markering

Med aktiviteter markeret i en tabel:

| Tast | Hvad den gør |
|---|---|
| `c` | {{label connectPage.keys.selectionCompare}} |
| `h` | {{label connectPage.keys.selectionHide}} |
| `H` | {{label connectPage.keys.selectionShow}} |
| `l` | {{label connectPage.keys.selectionLabel}} |
| `r` | {{label connectPage.keys.selectionFetchAgain}} |
| `x` | {{label connectPage.keys.selectionGpx}} |
| `X` | {{label connectPage.keys.selectionFit}} |

## At slå genvejene med én tast fra

**{{label connectPage.settings.browser.shortcuts}}** er en kontakt i sidens indstillinger for denne browser og i kontomenuen. Slået fra svarer ingen tast, der skriver et tegn, og ingen står på listen. Tasterne med Control eller Command bliver. Valget gemmes kun i denne browser og når aldrig telefonen.
