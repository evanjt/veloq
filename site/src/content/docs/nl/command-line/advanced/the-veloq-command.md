---
title: Het commando veloq
description: 'Elk subcommando van veloq, de vlaggen die ze delen, hoe het afdrukt voor scripts, de exitcodes en waar het zijn koppeling bewaart.'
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

`veloq` is een commando voor een computer die aan je telefoon is gekoppeld. Het doet wat de Connect-pagina doet, vanuit een terminal, dus het past in een script. De bibliotheek blijft op de telefoon, en elk commando vraagt om wat het nodig heeft.

{{diagram import-from-a-folder}}

## Koppelen

`veloq pair` toont een QR-code in de terminal. Open **{{label remoteLink.title}}** op de telefoon en scan hem binnen {{fact link.pairingSeconds}} seconden. De telefoon vraagt wat de computer mag doen voordat er iets wordt gedeeld.

{{walk settings-linked-devices}}

`--scope` somt op waar je naast lezen om vraagt, uit `read`, `import`, `edit` en `delete`. Zonder vraagt het commando om `import`, en lezen komt er altijd bij.

De koppeling staat in een bestand, één telefoon per bestand. Opnieuw koppelen vervangt haar. `--state` noemt een ander bestand, dus twee telefoons hebben twee statusbestanden nodig. `veloq agent --pair` bewaart de koppeling van de agent in een eigen bestand, naast dit bestand. Een link verloopt na {{fact link.idleDays}} dagen zonder verbinding, en elke verbinding verlengt hem.

## De subcommando's

| Commando | Wat het doet |
|---|---|
| `veloq pair` | Koppelt deze computer aan een telefoon. |
| `veloq phones` | Toont de telefoons die de link op dit netwerk aankondigen, en de gekoppelde. `--listen` stelt in hoeveel seconden er wordt geluisterd. |
| `veloq import PATH...` | Scant de paden, stuurt wat de telefoon mist, toont het voorbeeld van de telefoon en vraagt om bevestiging. |
| `veloq export --form FORM DIR` | Schrijft de bibliotheek naar een map. |
| `veloq get METHOD [JSON]` | Stelt de telefoon één leesvraag. Een methode die schrijft wordt geweigerd. |
| `veloq call METHOD [JSON]` | Roept elke methode aan, lezen en schrijven. |
| `veloq methods` | Toont elke methode, het recht dat ze nodig heeft en wat ze doet. |
| `veloq dash` | Het [terminaldashboard](../the-terminal-dashboard/). |
| `veloq agent` | Een [server voor een agent](../giving-an-agent-your-library/), die alleen leest. `--pair` koppelt eerst de agent. |
| `veloq connect` | Serveert de Connect-pagina vanaf deze computer. |
| `veloq relay` | Draait [een eigen relay](../../../connect/advanced/running-your-own-relay/). |

`veloq --help` en `veloq SUBCOMMAND --help` tonen elke vlag.

### Vlaggen die elk commando deelt

`--json` drukt één JSON-object per regel af, `--phone ADDR:PORT` geeft het directe adres van de telefoon (of `VELOQ_LINK_PHONE`) om te proberen vóór de relay, `--relay` en `--stun` noemen een eigen relay of STUN-server, `--direct-only` gebruikt de relay nooit, `--state` noemt het koppelbestand en `--wait-limit` stelt in hoeveel seconden er op de terugkeer van de telefoon wordt gewacht. Zonder `--wait-limit` wacht het commando eindeloos.

## Importeren

`veloq import` neemt mappen, bestanden en archieven van FIT-, GPX- en TCX-bestanden. Het vraagt de telefoon welke bestanden hij al heeft en stuurt alleen de rest. De telefoon scant ze en toont een voorbeeld, dat jij bevestigt, of `--yes` bevestigt het voor je. De telefoon moet open en ontgrendeld zijn om activiteiten binnen te laten komen.

`veloq import --watch --yes DIR` blijft draaien en importeert elk bestand dat verschijnt of verandert, zonder voorbeeld, dus het heeft `--yes` nodig. Een bestand telt zodra zijn grootte en tijd `--settle` seconden gelijk zijn gebleven (standaard 2), en de mappen worden opnieuw doorgelezen om de `--rescan` seconden (standaard 10) voor schijven die geen wijzigingsmeldingen sturen. Elk bestand eindigt als sent, held, duplicate, unreadable, rejected of waiting.

## Exporteren

`veloq export` schrijft `fit`, `gpx`, `table` of `decrypted`, passend bij FIT-bestanden, GPX-bestanden, Activiteitentabel en Open archief op de Connect-pagina. Het heeft geen verzegelde vorm, die de pagina en Python wel hebben. `--since` en `--until` nemen een dag als `YYYY-MM-DD`, gelezen als de wandklok waarop de activiteit is opgenomen en niet verschoven door de tijdzone van deze computer, of seconden op diezelfde klok, en `--sports` neemt sportfamilies uit Ride, Winter, Run, Water, Foot, Strength en Other.

## Uitvoer en exitcodes

Voortgang gaat naar standaardfout en resultaten naar standaarduitvoer. Met `--json` is elke regel één gebeurtenis: `scanned`, `sending`, `building`, `reading`, `importing`, `waiting`, `resumed`, `preview`, `declined`, `imported`, `watched` of `exported`. Een `waiting`-gebeurtenis zegt waarom: `background`, `dropped`, `silent` of `locked`. `locked` is een schrijfactie terwijl de telefoon niet voor je neus ligt, en Veloq openen laat haar doorgaan.

| Exit | Betekent |
|---|---|
| 0 | Klaar, of niets te sturen |
| 1 | Een fout, als tekst op standaardfout, of met `--json` als `error`-gebeurtenis op standaarduitvoer |
| 2 | Een import is geweigerd, of heeft niets opgeslagen |

Voor de telefoon staat de link van het commando als `veloq-link-example`.
