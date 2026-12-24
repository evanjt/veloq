---
title: Tastenkürzel
description: Jede Taste, auf die die Connect-Seite reagiert, wo sie funktioniert und wie du die Einzeltasten-Kürzel ausschaltest.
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

Die Connect-Seite reagiert überall auf die Tastatur. Drücke **?**, um die Tasten aufzulisten, die auf der aktuellen Seite funktionieren.

Tasten, die ein Zeichen tippen, bleiben einem Eingabefeld aus dem Weg: Sie tun nichts, solange du in einem Feld tippst, und nichts, wenn Strg, Befehl oder Alt gedrückt ist. Die Tasten mit Strg oder Befehl funktionieren immer.

## Überall

| Tasten | Was sie tun |
|---|---|
| `Ctrl K`, `⌘ K` | {{label connectPage.keys.palette}} |
| `/` | {{label connectPage.keys.search}} |
| `?` | {{label connectPage.keys.list}} |
| `Ctrl Z` | {{label connectPage.keys.undo}}. Jede Änderung bietet ihr Rückgängigmachen an, und die Taste nimmt die neueste zurück |
| `Ctrl S` | {{label connectPage.keys.saveView}} |
| `+`, `-` | Ein Diagramm vergrößern und verkleinern |

## Zu einer Seite springen

Eine Ziffer springt zu einer Seite. Ein Akkord ist `g` und dann ein Buchstabe, und der Buchstabe muss innerhalb von {{fact link.chordSeconds}} Sekunde folgen.

| Seite | Ziffer | Akkord |
|---|---|---|
| Aktivitäten | `1` | `g f` |
| Kalender | `2` | `g l` |
| Karte | `3` | `g m` |
| Routen | `4` | `g r` |
| Abschnitte | `5` | `g s` |
| Fitness | `6` | `g t` |
| Umfang | `7` | `g v` |
| Kurven | `8` | `g u` |
| Zonen | `9` | `g z` |
| Zeiträume | `0` | `g p` |
| Erkunden | | `g e` |
| Einblicke | | `g i` |
| Kraft | | `g x` |
| Übungen | | `g y` |
| Workouts | | `g w` |
| Bibliothek | | `g b` |
| Einstellungen | | `g c` |
| Aufnahmen | | `g d` |

## Bei einer Auswahl

Wenn in einer Tabelle Aktivitäten ausgewählt sind:

| Taste | Was sie tut |
|---|---|
| `c` | {{label connectPage.keys.selectionCompare}} |
| `h` | {{label connectPage.keys.selectionHide}} |
| `H` | {{label connectPage.keys.selectionShow}} |
| `l` | {{label connectPage.keys.selectionLabel}} |
| `r` | {{label connectPage.keys.selectionFetchAgain}} |
| `x` | {{label connectPage.keys.selectionGpx}} |
| `X` | {{label connectPage.keys.selectionFit}} |

## Die Einzeltasten-Kürzel ausschalten

**{{label connectPage.settings.browser.shortcuts}}** ist ein Schalter in den Einstellungen der Seite für diesen Browser und im Kontomenü. Ausgeschaltet reagiert keine Taste, die ein Zeichen tippt, und keine wird aufgelistet. Die Tasten mit Strg oder Befehl bleiben. Die Wahl gilt nur in diesem Browser und erreicht nie das Telefon.
