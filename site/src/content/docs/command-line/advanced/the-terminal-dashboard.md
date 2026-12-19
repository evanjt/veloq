---
title: The terminal dashboard
description: The twelve tabs of veloq dash, its keys, how often it asks the phone, and the sealed copy it keeps for when the phone is away.
sidebar:
  order: 2
claims:
  - says: The dashboard has twelve tabs, opened by the keys 1 to 9, 0, minus and equals.
    proof: modules/veloqrs/rust/veloq-cli/src/dash/tabs/mod.rs#TABS
  - says: The dashboard only reads, and it is in English only.
    proof: modules/veloqrs/rust/veloq-cli/src/dash/link.rs
  - says: A click works, and a right click is Escape.
    proof: modules/veloqrs/rust/veloq-cli/src/dash/app.rs
  - says: Colour fading needs 24-bit colour, and NO_COLOR is honoured.
    proof: modules/veloqrs/rust/veloq-cli/src/dash/palette.rs
  - says: The dashboard asks for changes about every 2 seconds.
    proof: modules/veloqrs/rust/veloq-cli/src/dash/link.rs
  - says: The dashboard asks for the live session about every 10 seconds.
    proof: modules/veloqrs/rust/veloq-cli/src/dash/app.rs#LIVE_EVERY
  - says: What was opened is kept in a sealed copy beside the pairing file, and drawn while the phone is away.
    proof: modules/veloqrs/rust/veloq-cli/src/copy.rs
  - says: The copy's key is worked out from the pairing file next to it, so it guards a copied folder and not a stolen computer.
    proof: modules/veloqrs/rust/veloq-cli/src/copy.rs
  - says: --no-copy keeps no copy and deletes the one kept.
    proof: modules/veloqrs/rust/veloq-cli/src/args.rs
---

`veloq dash` watches the library in a terminal. It holds one link to the phone and draws what the phone answers. It reads and never changes anything, so it asks only for the read right.

## The tabs

A key opens each tab, and Tab and the arrow keys move between them.

| Key | Tab | Its own keys |
|---|---|---|
| `1` | Summary | |
| `2` | Activities | Enter opens, Space marks (ten at most), `f` sport, `s` order, `/` search |
| `3` | Fitness | `[` and `]` choose 42, 90, 180 or 365 days |
| `4` | Insights | |
| `5` | Records | `[` and `]` choose 42, 90 or 365 days, or all |
| `6` | Sections | `v` swaps sections and routes, `s` order, `/` search, Enter opens |
| `7` | Calendar | `[` and `]` move four weeks |
| `8` | Zones | `[` and `]` choose 7, 28, 90 or 365 days, `s` sport |
| `9` | Curves | `[` and `]` compare 42, 90 or 365 days with the span before, `s` curve |
| `0` | Strength | `[` and `]` choose 28, 90 or 365 days |
| `-` | Compare | `a` axis, up and down pick a series, `x` clears the marks |
| `=` | Library | |

On every tab, `j` and `k`, Page Up, Page Down, Home and End move, `r` reads again, `c` reconnects, `m` gives the mouse back to the terminal and `q` quits. A click works, and a right click is Escape. `--no-mouse` leaves the mouse to the terminal from the start, so text can be selected.

## How figures are drawn

Each figure is drawn as its kind: filled areas for things that run on, bars for totals, dots with a star for the best over the engine's trend band for section attempts, and thin lines for curves and comparisons. Fading needs a terminal with 24-bit colour. Set `NO_COLOR` to turn colour off.

## Asking the phone

The dashboard asks the phone for changes about every 2 seconds and for the live session about every 10 seconds. <!-- figure: the poll default in dash/link.rs, a struct field no constant owns, and LIVE_EVERY in dash/app.rs --> The phone has to be open for it to answer. A read can be answered from the phone's short wake, which the [link page](../../../connect/advanced/what-the-link-sends/) describes.

## The copy it keeps

What the dashboard opens is kept sealed beside the pairing file, in `pairing.json.copy`, up to {{fact dash.copyAnswers}} answers, and is drawn while the phone is away. Past that, the answers read longest ago are dropped.

The seal's key is worked out from the pairing file next to it. It guards a copy of the folder taken without the pairing file, and it does not guard a computer that someone else uses as you. `--no-copy` keeps nothing and deletes the copy that is there.
