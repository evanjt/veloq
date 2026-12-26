---
title: Raccourcis clavier
description: Chaque touche à laquelle la page Connect répond, où elle marche, et comment couper celles à touche unique.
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

La page Connect répond au clavier partout. Appuie sur **?** pour lister les touches qui marchent sur la page où tu es.

Les touches qui tapent un caractère s'écartent d'un champ de saisie : elles ne font rien pendant que tu écris dans l'un d'eux, ni avec Ctrl, Commande ou Alt maintenue. Celles qui utilisent Ctrl ou Commande marchent toujours.

## Partout

| Touches | Ce qu'elles font |
|---|---|
| `Ctrl K`, `⌘ K` | {{label connectPage.keys.palette}} |
| `/` | {{label connectPage.keys.search}} |
| `?` | {{label connectPage.keys.list}} |
| `Ctrl Z` | {{label connectPage.keys.undo}}. Chaque modification propose son annulation, et la touche reprend la plus récente |
| `Ctrl S` | {{label connectPage.keys.saveView}} |
| `+`, `-` | Zoomer et dézoomer un graphique |

## Aller à une page

Un chiffre mène à une page. Un enchaînement, c'est `g` puis une lettre, et la lettre doit suivre dans {{fact link.chordSeconds}} seconde.

| Page | Chiffre | Enchaînement |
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

## Sur une sélection

Quand des activités sont sélectionnées dans un tableau :

| Touche | Ce qu'elle fait |
|---|---|
| `c` | {{label connectPage.keys.selectionCompare}} |
| `h` | {{label connectPage.keys.selectionHide}} |
| `H` | {{label connectPage.keys.selectionShow}} |
| `l` | {{label connectPage.keys.selectionLabel}} |
| `r` | {{label connectPage.keys.selectionFetchAgain}} |
| `x` | {{label connectPage.keys.selectionGpx}} |
| `X` | {{label connectPage.keys.selectionFit}} |

## Couper les raccourcis à touche unique

**{{label connectPage.settings.browser.shortcuts}}** est un interrupteur dans les réglages de la page pour ce navigateur, et dans le menu du compte. Éteint, aucune touche qui tape un caractère ne répond, et aucune n'est listée. Les touches avec Ctrl ou Commande restent. Le choix n'est gardé que dans ce navigateur et n'atteint jamais le téléphone.
