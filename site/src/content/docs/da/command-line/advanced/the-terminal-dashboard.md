---
title: Terminaldashboardet
description: De tolv faner i veloq dash, dets taster, hvor ofte det spørger telefonen, og den forseglede kopi, det beholder til, når telefonen er væk.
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

`veloq dash` holder øje med biblioteket i en terminal. Det har ét link til telefonen og tegner det, telefonen svarer. Det læser og ændrer aldrig noget, så det beder kun om læseretten.

## Fanerne

En tast åbner hver fane, og Tab og piletasterne skifter mellem dem.

| Tast | Fane | Dens egne taster |
|---|---|---|
| `1` | Oversigt | |
| `2` | Aktiviteter | Enter åbner, mellemrum markerer (højst ti), `f` sport, `s` rækkefølge, `/` søg |
| `3` | Kondition | `[` og `]` vælger 42, 90, 180 eller 365 dage |
| `4` | Indsigter | |
| `5` | Rekorder | `[` og `]` vælger 42, 90 eller 365 dage, eller alle |
| `6` | Strækninger | `v` skifter mellem strækninger og ruter, `s` rækkefølge, `/` søg, Enter åbner |
| `7` | Kalender | `[` og `]` flytter fire uger |
| `8` | Zoner | `[` og `]` vælger 7, 28, 90 eller 365 dage, `s` sport |
| `9` | Kurver | `[` og `]` sammenligner 42, 90 eller 365 dage med perioden før, `s` kurve |
| `0` | Styrke | `[` og `]` vælger 28, 90 eller 365 dage |
| `-` | Sammenlign | `a` akse, op og ned vælger en serie, `x` rydder markeringerne |
| `=` | Bibliotek | |

På hver fane flytter `j` og `k`, Page Up, Page Down, Home og End, `r` læser igen, `c` forbinder igen, `m` giver musen tilbage til terminalen og `q` afslutter. Et klik virker, og et højreklik er Escape. `--no-mouse` overlader musen til terminalen fra starten, så tekst kan markeres.

## Hvordan tal tegnes

Hvert tal tegnes som sin slags: fyldte flader for ting, der løber videre, søjler for totaler, prikker med en stjerne for det bedste over motorens tendensbånd for strækningsforsøg og tynde linjer for kurver og sammenligninger. Udtoning kræver en terminal med 24-bit farver. Sæt `NO_COLOR` for at slå farver fra.

## At spørge telefonen

Dashboardet spørger telefonen om ændringer cirka hvert 2. sekund og om den levende session cirka hvert 10. sekund. <!-- figure: the poll default in dash/link.rs, a struct field no constant owns, and LIVE_EVERY in dash/app.rs --> Telefonen skal være åben for at svare. En læsning kan besvares fra telefonens korte opvågning, som [linksiden](../../../connect/advanced/what-the-link-sends/) beskriver.

## Kopien, det beholder

Det, dashboardet åbner, gemmes forseglet ved siden af parringsfilen, i `pairing.json.copy`, op til {{fact dash.copyAnswers}} svar, og tegnes, mens telefonen er væk. Ud over det droppes de svar, der blev læst for længst tid siden.

Forseglingens nøgle regnes ud fra parringsfilen ved siden af. Den beskytter en kopi af mappen taget uden parringsfilen, og den beskytter ikke en computer, som en anden bruger som dig. `--no-copy` gemmer intet og sletter den kopi, der er der.
