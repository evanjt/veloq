---
title: La dashboard da terminale
description: I dodici tab di veloq dash, i suoi tasti, quanto spesso interroga il telefono e la copia sigillata che tiene per quando il telefono è lontano.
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

`veloq dash` tiene d'occhio la libreria in un terminale. Mantiene un collegamento con il telefono e disegna ciò che il telefono risponde. Legge e non cambia mai nulla, quindi chiede solo il permesso di lettura.

## I tab

Ogni tab si apre con un tasto, e Tab e i tasti freccia si spostano fra loro.

| Tasto | Tab | Tasti propri |
|---|---|---|
| `1` | Summary | |
| `2` | Activities | Invio apre, Spazio segna (dieci al massimo), `f` sport, `s` ordine, `/` ricerca |
| `3` | Fitness | `[` e `]` scelgono 42, 90, 180 o 365 giorni |
| `4` | Insights | |
| `5` | Records | `[` e `]` scelgono 42, 90 o 365 giorni, oppure tutto |
| `6` | Sections | `v` alterna sezioni e percorsi, `s` ordine, `/` ricerca, Invio apre |
| `7` | Calendar | `[` e `]` si spostano di quattro settimane |
| `8` | Zones | `[` e `]` scelgono 7, 28, 90 o 365 giorni, `s` sport |
| `9` | Curves | `[` e `]` confrontano 42, 90 o 365 giorni con il periodo prima, `s` curva |
| `0` | Strength | `[` e `]` scelgono 28, 90 o 365 giorni |
| `-` | Compare | `a` asse, su e giù scelgono una serie, `x` cancella i segni |
| `=` | Library | |

Su ogni tab, `j` e `k`, Pag su, Pag giù, Home e Fine si spostano, `r` rilegge, `c` si riconnette, `m` restituisce il mouse al terminale e `q` esce. Il clic funziona, e il clic destro è Esc. `--no-mouse` lascia il mouse al terminale fin dall'inizio, così si può selezionare il testo.

## Come si disegnano i numeri

Ogni numero è disegnato secondo il suo tipo: aree piene per ciò che scorre, barre per i totali, punti con una stella per il migliore sopra la banda di tendenza del motore per i tentativi sulle sezioni, e linee sottili per curve e confronti. La sfumatura richiede un terminale con colore a 24 bit. Imposta `NO_COLOR` per spegnere il colore.

## Interrogare il telefono

La dashboard chiede al telefono i cambiamenti circa ogni 2 secondi e la sessione dal vivo circa ogni 10 secondi. <!-- figure: the poll default in dash/link.rs, a struct field no constant owns, and LIVE_EVERY in dash/app.rs --> Il telefono deve essere aperto perché risponda. Una lettura può avere risposta dal breve risveglio del telefono, che la [pagina sul collegamento](../../../connect/advanced/what-the-link-sends/) descrive.

## La copia che tiene

Ciò che la dashboard apre viene conservato sigillato accanto al file di abbinamento, in `pairing.json.copy`, fino a {{fact dash.copyAnswers}} risposte, e viene disegnato mentre il telefono è lontano. Oltre quel limite, le risposte lette da più tempo vengono scartate.

La chiave del sigillo si ricava dal file di abbinamento accanto. Protegge una copia della cartella presa senza il file di abbinamento, e non protegge un computer che qualcun altro usa al posto tuo. `--no-copy` non conserva nulla ed elimina la copia presente.
