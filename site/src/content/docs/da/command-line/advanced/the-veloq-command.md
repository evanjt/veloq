---
title: Kommandoen veloq
description: Hver underkommando i veloq, de flag, de deler, hvordan den udskriver til scripts, dens exitkoder, og hvor den gemmer sin parring.
sidebar:
  order: 1
translatedFrom: f3053c897d4650db8c7d99219f2525fde770cd3c
claims:
  - says: Pairing again replaces the pairing, so a state file holds one phone.
    proof: modules/veloqrs/rust/veloq-link-client/src/saved.rs
  - says: The pairing is kept in the file named by --state, else VELOQ_STATE, else veloq/pairing.json in the platform's config folder.
    proof: modules/veloqrs/rust/veloq-cli/src/link.rs#state_path
  - says: The command exits with 0 when done or when there is nothing to send, 1 on an error, and 2 when an import was declined or stored nothing.
    proof: modules/veloqrs/rust/veloq-cli/src/main.rs
  - says: With --json an error is printed on standard output as an object with the event error and a message.
    proof: modules/veloqrs/rust/veloq-cli/src/main.rs#finish
  - says: With --json each line is one event, and the events are scanned, sending, building, reading, importing, waiting, resumed, preview, declined, imported, watched and exported.
    proof: modules/veloqrs/rust/veloq-cli/src/report.rs
  - says: A waiting event says why, as background, dropped, silent or locked.
    proof: modules/veloqrs/rust/veloq-cli/src/report.rs
  - says: The command reads FIT, GPX and TCX files, loose or inside ZIP, GZ, TAR and TGZ archives, and a folder of them.
    proof: modules/veloqrs/rust/veloq-cli/src/scan.rs
  - says: veloq get refuses a method that writes, and veloq call runs any method.
    proof: modules/veloqrs/rust/veloq-cli/src/args.rs
  - says: veloq pair asks for the import right unless told otherwise, and always adds the read right.
    proof: modules/veloqrs/rust/veloq-cli/src/args.rs
  - says: The export forms are fit, gpx, table and decrypted, and the command has no sealed form.
    proof: modules/veloqrs/rust/veloq-cli/src/args.rs
  - says: Export takes a period with --since and --until and sport families with --sports.
    proof: modules/veloqrs/rust/veloq-cli/src/args.rs
  - says: With --watch, a file is taken once its size and time have stayed the same for --settle seconds, and the folders are listed again every --rescan seconds.
    proof: modules/veloqrs/rust/veloq-cli/src/watch.rs
  - says: The command names itself to the phone as veloq-link-example.
    proof: modules/veloqrs/rust/veloq-link-client/src/lib.rs
---

`veloq` er en kommando til en computer, der er koblet til din telefon. Den gør det, Connect-siden gør, fra en terminal, så den kan stå i et script. Biblioteket bliver på telefonen, og hver kommando beder om det, den har brug for.

{{diagram import-from-a-folder}}

## At koble

`veloq pair` viser en QR-kode i terminalen. Åbn **{{label remoteLink.title}}** på telefonen, og scan den inden for {{fact link.pairingSeconds}} sekunder. Telefonen spørger, hvad computeren må, før noget deles.

{{walk settings-linked-devices}}

`--scope` lister, hvad der bedes om ud over læsning, blandt `read`, `import`, `edit` og `delete`. Uden den beder kommandoen om `import`, og læsning føjes altid til.

Parringen gemmes i en fil, én telefon til en fil. At parre igen erstatter den. `--state` angiver en anden fil, så to telefoner kræver to tilstandsfiler. `veloq agent --pair` gemmer agentens parring i en fil for sig, ved siden af denne. Et link udløber efter {{fact link.idleDays}} dage uden forbindelse, og hver forbindelse fornyer det.

## Underkommandoerne

| Kommando | Hvad den gør |
|---|---|
| `veloq pair` | Kobler denne computer til en telefon. |
| `veloq phones` | Lister de telefoner, der annoncerer linket på dette netværk, og den parrede. `--listen` sætter, hvor mange sekunder der lyttes. |
| `veloq import PATH...` | Gennemsøger stierne, sender det, telefonen mangler, viser telefonens forhåndsvisning og spørger. |
| `veloq export --form FORM DIR` | Skriver biblioteket ind i en mappe. |
| `veloq get METHOD [JSON]` | Spørger telefonen om én læsning. En metode, der skriver, afvises. |
| `veloq call METHOD [JSON]` | Kalder en vilkårlig metode, læsninger og skrivninger. |
| `veloq methods` | Lister hver metode, den ret den kræver, og hvad den gør. |
| `veloq dash` | [Terminaldashboardet](../the-terminal-dashboard/). |
| `veloq agent` | En [server til en agent](../giving-an-agent-your-library/), som kun læser. `--pair` kobler først agenten. |
| `veloq connect` | Serverer Connect-siden fra denne computer. |
| `veloq relay` | Kører [et relæ til dig selv](../../../connect/advanced/running-your-own-relay/). |

`veloq --help` og `veloq SUBCOMMAND --help` lister hvert flag.

### Flag, hver kommando deler

`--json` udskriver ét JSON-objekt pr. linje, `--phone ADDR:PORT` giver telefonens direkte adresse (eller `VELOQ_LINK_PHONE`) til at prøve før relæet, `--relay` og `--stun` angiver et relæ eller en STUN-server, du selv har, `--direct-only` bruger aldrig relæet, `--state` angiver parringsfilen, og `--wait-limit` sætter, hvor mange sekunder der ventes på, at telefonen vender tilbage. Uden `--wait-limit` venter kommandoen for evigt.

## At importere

`veloq import` tager mapper, filer og arkiver af FIT-, GPX- og TCX-filer. Den spørger telefonen, hvilke filer den allerede har, og sender kun resten. Telefonen gennemsøger dem og viser en forhåndsvisning, som du bekræfter, eller som `--yes` bekræfter for dig. Telefonen skal være åben og oplåst, for at aktiviteter kan lande.

`veloq import --watch --yes DIR` bliver ved med at køre og importerer hver fil, der dukker op eller ændrer sig, uden forhåndsvisning, så den kræver `--yes`. En fil tæller, når dens størrelse og tid har holdt sig ens i `--settle` sekunder (2 som standard), og mapperne listes igen hvert `--rescan` sekund (10 som standard) for drev, der ikke sender ændringsmeddelelser. Hver fil ender som sendt, holdt, dublet, ulæselig, afvist eller ventende.

## At eksportere

`veloq export` skriver `fit`, `gpx`, `table` eller `decrypted`, svarende til Connect-sidens FIT-filer, GPX-filer, Aktivitetstabel og Åbent arkiv. Den har ingen forseglet form, som siden og Python har. `--since` og `--until` tager en dag som `YYYY-MM-DD`, læst som det vægur, aktiviteten blev optaget på, og ikke flyttet af denne computers zone, eller sekunder på det samme ur, og `--sports` tager sportsfamilier blandt Ride, Winter, Run, Water, Foot, Strength og Other.

## Output og exitkoder

Fremdrift går til standard error og resultater til standard output. Med `--json` er hver linje én begivenhed: `scanned`, `sending`, `building`, `reading`, `importing`, `waiting`, `resumed`, `preview`, `declined`, `imported`, `watched` eller `exported`. En `waiting`-begivenhed siger hvorfor: `background`, `dropped`, `silent` eller `locked`. `locked` er en skrivning, mens telefonen ikke er foran dig, og at åbne Veloq lader den gå videre.

| Exit | Betyder |
|---|---|
| 0 | Færdig, eller intet at sende |
| 1 | En fejl, som tekst på standard error, eller som en `error`-begivenhed på standard output med `--json` |
| 2 | En import blev afvist eller gemte intet |

For telefonen står kommandoens link opført som `veloq-link-example`.
