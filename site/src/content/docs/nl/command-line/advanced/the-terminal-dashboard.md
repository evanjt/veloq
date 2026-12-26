---
title: Het terminaldashboard
description: 'De twaalf tabs van veloq dash, zijn toetsen, hoe vaak hij de telefoon vraagt en de verzegelde kopie die hij bewaart voor als de telefoon weg is.'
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

`veloq dash` houdt de bibliotheek in de gaten in een terminal. Hij houdt één link met de telefoon en tekent wat de telefoon antwoordt. Hij leest en wijzigt nooit iets, dus hij vraagt alleen het leesrecht.

## De tabs

Een toets opent elke tab, en Tab en de pijltjestoetsen gaan van de ene naar de andere.

| Toets | Tab | Eigen toetsen |
|---|---|---|
| `1` | Samenvatting | |
| `2` | Activiteiten | Enter opent, Spatie markeert (hoogstens tien), `f` sport, `s` volgorde, `/` zoeken |
| `3` | Fitness | `[` en `]` kiezen 42, 90, 180 of 365 dagen |
| `4` | Inzichten | |
| `5` | Records | `[` en `]` kiezen 42, 90 of 365 dagen, of alles |
| `6` | Secties | `v` wisselt tussen secties en routes, `s` volgorde, `/` zoeken, Enter opent |
| `7` | Kalender | `[` en `]` gaan vier weken verder |
| `8` | Zones | `[` en `]` kiezen 7, 28, 90 of 365 dagen, `s` sport |
| `9` | Curves | `[` en `]` vergelijken 42, 90 of 365 dagen met de periode ervoor, `s` curve |
| `0` | Kracht | `[` en `]` kiezen 28, 90 of 365 dagen |
| `-` | Vergelijken | `a` as, omhoog en omlaag kiezen een reeks, `x` wist de markeringen |
| `=` | Bibliotheek | |

Op elke tab gaan `j` en `k`, Page Up, Page Down, Home en End omhoog en omlaag, `r` leest opnieuw, `c` verbindt opnieuw, `m` geeft de muis terug aan de terminal en `q` sluit af. Klikken werkt, en een rechtsklik is Escape. `--no-mouse` laat de muis vanaf het begin aan de terminal, zodat je tekst kunt selecteren.

## Hoe cijfers worden getekend

Elk cijfer wordt getekend naar zijn soort: gevulde vlakken voor wat doorloopt, staven voor totalen, stippen met een ster voor de beste over de trendband van de engine bij pogingen op een sectie, en dunne lijnen voor curves en vergelijkingen. Vervagen vraagt een terminal met 24-bit kleur. Zet `NO_COLOR` om kleur uit te zetten.

## De telefoon vragen

Het dashboard vraagt de telefoon ongeveer elke 2 seconden om wijzigingen en ongeveer elke 10 seconden om de live sessie. <!-- figure: the poll default in dash/link.rs, a struct field no constant owns, and LIVE_EVERY in dash/app.rs --> De telefoon moet open zijn om te kunnen antwoorden. Een leesvraag kan worden beantwoord vanuit het korte wakker worden van de telefoon, dat de [linkpagina](../../../connect/advanced/what-the-link-sends/) beschrijft.

## De kopie die hij bewaart

Wat het dashboard opent, wordt verzegeld bewaard naast het koppelbestand, in `pairing.json.copy`, tot {{fact dash.copyAnswers}} antwoorden, en wordt getekend terwijl de telefoon weg is. Is dat vol, dan vallen de antwoorden die het langst geleden zijn gelezen eraf.

De sleutel van het zegel wordt afgeleid van het koppelbestand ernaast. Hij beschermt een kopie van de map die zonder het koppelbestand is genomen, en niet een computer die iemand anders als jou gebruikt. `--no-copy` bewaart niets en verwijdert de kopie die er is.
