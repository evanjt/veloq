---
title: Atalhos de teclado
description: Cada tecla a que a página Connect responde, onde funciona e como desligar as de uma tecla só.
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

A página Connect responde ao teclado em todo lugar. Aperte **?** para listar as teclas que funcionam na página em que você está.

As teclas que digitam um caractere saem do caminho dos campos: não fazem nada enquanto você digita num campo, nem com Control, Command ou Alt apertado. As que usam Control ou Command sempre funcionam.

## Em qualquer lugar

| Teclas | O que fazem |
|---|---|
| `Ctrl K`, `⌘ K` | {{label connectPage.keys.palette}} |
| `/` | {{label connectPage.keys.search}} |
| `?` | {{label connectPage.keys.list}} |
| `Ctrl Z` | {{label connectPage.keys.undo}}. Toda edição oferece o seu desfazer, e a tecla desfaz a mais recente |
| `Ctrl S` | {{label connectPage.keys.saveView}} |
| `+`, `-` | Aproximar e afastar um gráfico |

## Ir para uma página

Um dígito vai a uma página. Um acorde é `g` e depois uma letra, e a letra precisa vir dentro de {{fact link.chordSeconds}} segundo.

| Página | Dígito | Acorde |
|---|---|---|
| Atividades | `1` | `g f` |
| Calendário | `2` | `g l` |
| Mapa | `3` | `g m` |
| Rotas | `4` | `g r` |
| Seções | `5` | `g s` |
| Fitness | `6` | `g t` |
| Volume | `7` | `g v` |
| Curvas | `8` | `g u` |
| Zonas | `9` | `g z` |
| Períodos | `0` | `g p` |
| Explorar | | `g e` |
| Insights | | `g i` |
| Força | | `g x` |
| Exercícios | | `g y` |
| Treinos | | `g w` |
| Biblioteca | | `g b` |
| Ajustes | | `g c` |
| Gravações | | `g d` |

## Numa seleção

Com atividades selecionadas numa tabela:

| Tecla | O que faz |
|---|---|
| `c` | {{label connectPage.keys.selectionCompare}} |
| `h` | {{label connectPage.keys.selectionHide}} |
| `H` | {{label connectPage.keys.selectionShow}} |
| `l` | {{label connectPage.keys.selectionLabel}} |
| `r` | {{label connectPage.keys.selectionFetchAgain}} |
| `x` | {{label connectPage.keys.selectionGpx}} |
| `X` | {{label connectPage.keys.selectionFit}} |

## Desligar os atalhos de uma tecla só

**{{label connectPage.settings.browser.shortcuts}}** é uma chave nos ajustes da página para este navegador, e no menu da conta. Desligada, nenhuma tecla que digita um caractere responde, e nenhuma é listada. As teclas com Control ou Command continuam. A escolha fica guardada só neste navegador e nunca chega ao celular.
