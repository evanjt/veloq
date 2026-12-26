---
title: "Panel w terminalu"
description: "Dwanaście kart veloq dash, jego klawisze, jak często pyta telefon i zapieczętowana kopia, którą trzyma na czas, gdy telefonu nie ma."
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

`veloq dash` pozwala patrzeć na bibliotekę w terminalu. Trzyma jedno połączenie z telefonem i rysuje to, co telefon odpowie. Czyta i niczego nie zmienia, więc prosi tylko o prawo odczytu.

## Karty

Każdą kartę otwiera klawisz, a między nimi poruszają Tab i strzałki.

| Klawisz | Karta | Jej własne klawisze |
|---|---|---|
| `1` | Summary | |
| `2` | Activities | Enter otwiera, Spacja zaznacza (najwyżej dziesięć), `f` sport, `s` kolejność, `/` szukanie |
| `3` | Fitness | `[` i `]` wybierają 42, 90, 180 lub 365 dni |
| `4` | Insights | |
| `5` | Records | `[` i `]` wybierają 42, 90 lub 365 dni albo wszystko |
| `6` | Sections | `v` przełącza odcinki i trasy, `s` kolejność, `/` szukanie, Enter otwiera |
| `7` | Calendar | `[` i `]` przesuwają o cztery tygodnie |
| `8` | Zones | `[` i `]` wybierają 7, 28, 90 lub 365 dni, `s` sport |
| `9` | Curves | `[` i `]` porównują 42, 90 lub 365 dni z poprzednim okresem, `s` krzywa |
| `0` | Strength | `[` i `]` wybierają 28, 90 lub 365 dni |
| `-` | Compare | `a` oś, góra i dół wybierają serię, `x` czyści zaznaczenia |
| `=` | Library | |

Na każdej karcie `j` i `k`, Page Up, Page Down, Home i End poruszają, `r` czyta od nowa, `c` łączy ponownie, `m` oddaje mysz terminalowi, a `q` kończy. Klik działa, a prawy klik to Escape. `--no-mouse` od początku zostawia mysz terminalowi, żeby można było zaznaczać tekst.

## Jak rysowane są liczby

Każda liczba jest rysowana zgodnie ze swoim rodzajem: wypełnione pola dla tego, co trwa, słupki dla sum, kropki z gwiazdką dla najlepszego wyniku na tle pasma trendu z silnika przy podejściach do odcinków, a cienkie linie dla krzywych i porównań. Płynne zanikanie wymaga terminala z 24-bitowym kolorem. Ustaw `NO_COLOR`, żeby wyłączyć kolor.

## Pytanie telefonu

Panel pyta telefon o zmiany mniej więcej co 2 sekundy, a o sesję na żywo mniej więcej co 10 sekund. <!-- figure: the poll default in dash/link.rs, a struct field no constant owns, and LIVE_EVERY in dash/app.rs --> Telefon musi być otwarty, żeby odpowiedzieć. Odczyt może dostać odpowiedź z krótkiego wybudzenia telefonu, które opisuje [strona o połączeniu](../../../connect/advanced/what-the-link-sends/).

## Kopia, którą trzyma

To, co panel otworzył, jest trzymane w zapieczętowanej kopii obok pliku sparowania, w `pairing.json.copy`, do {{fact dash.copyAnswers}} odpowiedzi, i jest rysowane, gdy telefonu nie ma. Ponad ten limit odpowiedzi czytane najdawniej są porzucane.

Klucz pieczęci jest wyliczany z leżącego obok pliku sparowania. Chroni kopię folderu wziętą bez pliku sparowania i nie chroni komputera, którego ktoś inny używa jako ciebie. `--no-copy` niczego nie trzyma i usuwa kopię, która tam jest.
