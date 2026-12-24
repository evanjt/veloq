---
title: Das Terminal-Dashboard
description: Die zwölf Tabs von veloq dash, seine Tasten, wie oft es das Telefon fragt und die versiegelte Kopie, die es für den Fall behält, dass das Telefon nicht da ist.
sidebar:
  order: 2
translatedFrom: e8237818d4648a7280fb9e2697f0dd54a59ee854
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
`veloq dash` beobachtet die Bibliothek in einem Terminal. Es hält einen Link zum Telefon und zeichnet, was das Telefon antwortet. Es liest nur und ändert nie etwas, deshalb fragt es nur nach dem Leserecht.

## Die Tabs

Jeder Tab öffnet sich mit einer Taste, und mit Tab und den Pfeiltasten wechselst du zwischen ihnen.

| Taste | Tab | Eigene Tasten |
|---|---|---|
| `1` | Summary | |
| `2` | Activities | Enter öffnet, Leertaste markiert (höchstens zehn), `f` Sportart, `s` Reihenfolge, `/` Suche |
| `3` | Fitness | `[` und `]` wählen 42, 90, 180 oder 365 Tage |
| `4` | Insights | |
| `5` | Records | `[` und `]` wählen 42, 90 oder 365 Tage oder alle |
| `6` | Sections | `v` wechselt zwischen Abschnitten und Routen, `s` Reihenfolge, `/` Suche, Enter öffnet |
| `7` | Calendar | `[` und `]` springen vier Wochen |
| `8` | Zones | `[` und `]` wählen 7, 28, 90 oder 365 Tage, `s` Sportart |
| `9` | Curves | `[` und `]` vergleichen 42, 90 oder 365 Tage mit dem Zeitraum davor, `s` Kurve |
| `0` | Strength | `[` und `]` wählen 28, 90 oder 365 Tage |
| `-` | Compare | `a` Achse, hoch und runter wählen eine Reihe, `x` löscht die Markierungen |
| `=` | Library | |

Auf jedem Tab bewegen `j` und `k`, Bild hoch, Bild runter, Pos1 und Ende, `r` liest neu, `c` verbindet neu, `m` gibt die Maus ans Terminal zurück und `q` beendet. Ein Klick funktioniert, und ein Rechtsklick ist Escape. `--no-mouse` überlässt die Maus von Anfang an dem Terminal, damit sich Text markieren lässt.

## Wie Zahlen gezeichnet werden

Jede Zahl wird in der Form gezeichnet, die zu ihr passt: gefüllte Flächen für Dinge, die weiterlaufen, Balken für Summen, Punkte mit einem Stern für die beste Leistung über dem Trendband der Engine bei Abschnittsversuchen und dünne Linien für Kurven und Vergleiche. Das Ausblenden braucht ein Terminal mit 24-Bit-Farbe. Setze `NO_COLOR`, um die Farbe abzuschalten.

## Das Telefon fragen

Das Dashboard fragt das Telefon etwa alle 2 Sekunden nach Änderungen und etwa alle 10 Sekunden nach der laufenden Sitzung. <!-- figure: the poll default in dash/link.rs, a struct field no constant owns, and LIVE_EVERY in dash/app.rs --> Das Telefon muss geöffnet sein, damit es antworten kann. Ein Lesezugriff kann aus dem kurzen Aufwachen des Telefons beantwortet werden, das die [Link-Seite](../../../connect/advanced/what-the-link-sends/) beschreibt.

## Die Kopie, die es behält

Was das Dashboard öffnet, wird versiegelt neben der Verknüpfungsdatei abgelegt, in `pairing.json.copy`, bis zu {{fact dash.copyAnswers}} Antworten, und wird gezeichnet, solange das Telefon nicht da ist. Darüber hinaus werden die Antworten verworfen, die am längsten zurückliegen.

Der Schlüssel des Siegels wird aus der Verknüpfungsdatei daneben abgeleitet. Er schützt eine Kopie des Ordners, die ohne die Verknüpfungsdatei gezogen wurde, und er schützt nicht einen Computer, den jemand anderes als du benutzt. `--no-copy` behält nichts und löscht die vorhandene Kopie.
