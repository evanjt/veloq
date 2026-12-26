---
title: Atajos de teclado
description: Cada tecla a la que responde la página de Connect, dónde funciona y cómo desactivar las de una sola tecla.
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

La página de Connect responde al teclado en todas partes. Pulsa **?** para listar las teclas que funcionan en la página donde estás.

Las teclas que escriben un carácter no estorban a un campo: no hacen nada mientras escribes en uno, ni con Control, Comando o Alt pulsados. Las que usan Control o Comando funcionan siempre.

## En todas partes

| Teclas | Qué hacen |
|---|---|
| `Ctrl K`, `⌘ K` | {{label connectPage.keys.palette}} |
| `/` | {{label connectPage.keys.search}} |
| `?` | {{label connectPage.keys.list}} |
| `Ctrl Z` | {{label connectPage.keys.undo}}. Cada edición ofrece su deshacer, y la tecla revierte la más reciente |
| `Ctrl S` | {{label connectPage.keys.saveView}} |
| `+`, `-` | Acercar y alejar un gráfico |

## Ir a una página

Un dígito lleva a una página. Un acorde es `g` y luego una letra, y la letra tiene que llegar dentro de {{fact link.chordSeconds}} segundo.

| Página | Dígito | Acorde |
|---|---|---|
| Actividades | `1` | `g f` |
| Calendario | `2` | `g l` |
| Mapa | `3` | `g m` |
| Rutas | `4` | `g r` |
| Secciones | `5` | `g s` |
| Fitness | `6` | `g t` |
| Volumen | `7` | `g v` |
| Curvas | `8` | `g u` |
| Zonas | `9` | `g z` |
| Periodos | `0` | `g p` |
| Explorar | | `g e` |
| Insights | | `g i` |
| Fuerza | | `g x` |
| Ejercicios | | `g y` |
| Entrenamientos | | `g w` |
| Biblioteca | | `g b` |
| Ajustes | | `g c` |
| Grabaciones | | `g d` |

## Sobre una selección

Con actividades seleccionadas en una tabla:

| Tecla | Qué hace |
|---|---|
| `c` | {{label connectPage.keys.selectionCompare}} |
| `h` | {{label connectPage.keys.selectionHide}} |
| `H` | {{label connectPage.keys.selectionShow}} |
| `l` | {{label connectPage.keys.selectionLabel}} |
| `r` | {{label connectPage.keys.selectionFetchAgain}} |
| `x` | {{label connectPage.keys.selectionGpx}} |
| `X` | {{label connectPage.keys.selectionFit}} |

## Desactivar los atajos de una sola tecla

**{{label connectPage.settings.browser.shortcuts}}** es un interruptor en los ajustes de la página para este navegador, y en el menú de la cuenta. Desactivado, ninguna tecla que escribe un carácter responde, y ninguna se lista. Las teclas con Control o Comando se quedan. La elección se guarda solo en este navegador y nunca llega al teléfono.
