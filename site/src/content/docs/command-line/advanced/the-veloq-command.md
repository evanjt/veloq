---
title: The veloq command
description: Every veloq subcommand, the flags they share, how it prints for scripts, its exit codes, and where it keeps its pairing.
sidebar:
  order: 1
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

`veloq` is a command for a computer that is linked to your phone. It does what the Connect page does, from a terminal, so it can sit in a script. The library stays on the phone, and each command asks for what it needs.

{{diagram import-from-a-folder}}

## Linking

`veloq pair` shows a QR code in the terminal. Open **{{label remoteLink.title}}** on the phone and scan it within {{fact link.pairingSeconds}} seconds. The phone asks what the computer may do before anything is shared.

{{walk settings-linked-devices}}

`--scope` lists what to ask for besides reading, from `read`, `import`, `edit` and `delete`. Without it the command asks for `import`, and reading is always added.

The pairing is kept in a file, one phone to a file. Pairing again replaces it. `--state` names another file, so two phones need two state files. `veloq agent --pair` keeps the agent's pairing in a file of its own, beside this one. A link lapses after {{fact link.idleDays}} days with no connection, and each connection renews it.

## The subcommands

| Command | What it does |
|---|---|
| `veloq pair` | Links this computer to a phone. |
| `veloq phones` | Lists the phones announcing the link on this network, and the paired one. `--listen` sets how many seconds to listen for. |
| `veloq import PATH...` | Scans the paths, sends what the phone lacks, shows the phone's preview and asks. |
| `veloq export --form FORM DIR` | Writes the library into a folder. |
| `veloq get METHOD [JSON]` | Asks the phone one read. A method that writes is refused. |
| `veloq call METHOD [JSON]` | Calls any method, reads and writes. |
| `veloq methods` | Lists every method, the right it needs and what it does. |
| `veloq dash` | The [terminal dashboard](../the-terminal-dashboard/). |
| `veloq agent` | A [server for an agent](../giving-an-agent-your-library/), which reads only. `--pair` links the agent first. |
| `veloq connect` | Serves the Connect page from this computer. |
| `veloq relay` | Runs [a relay of your own](../../../connect/advanced/running-your-own-relay/). |

`veloq --help` and `veloq SUBCOMMAND --help` list every flag.

### Flags every command shares

`--json` prints one JSON object a line, `--phone ADDR:PORT` gives the phone's direct address (or `VELOQ_LINK_PHONE`) to try before the relay, `--relay` and `--stun` name a relay or STUN server of your own, `--direct-only` never uses the relay, `--state` names the pairing file, and `--wait-limit` sets how many seconds to wait for the phone to come back. Without `--wait-limit` the command waits for ever.

## Importing

`veloq import` takes folders, files and archives of FIT, GPX and TCX files. It asks the phone which files it already holds and sends only the rest. The phone scans them and shows a preview, which you confirm, or `--yes` confirms for you. The phone has to be open and unlocked for activities to land.

`veloq import --watch --yes DIR` keeps running and imports each file that appears or changes, with no preview, so it needs `--yes`. A file counts once its size and time have stayed the same for `--settle` seconds (2 by default), and the folders are listed again every `--rescan` seconds (10 by default) for drives that send no change notices. Each file ends as sent, held, duplicate, unreadable, rejected or waiting.

## Exporting

`veloq export` writes `fit`, `gpx`, `table` or `decrypted`, matching the Connect page's FIT files, GPX files, Activity table and Open archive. It has no sealed form, which the page and Python do have. `--since` and `--until` take a day as `YYYY-MM-DD`, read as the wall clock the activity was recorded on and not shifted by this computer's zone, or seconds on that same clock, and `--sports` takes sport families from Ride, Winter, Run, Water, Foot, Strength and Other.

## Output and exit codes

Progress goes to standard error and results to standard output. With `--json`, each line is one event: `scanned`, `sending`, `building`, `reading`, `importing`, `waiting`, `resumed`, `preview`, `declined`, `imported`, `watched` or `exported`. A `waiting` event says why: `background`, `dropped`, `silent` or `locked`. `locked` is a write while the phone is not in front of you, and opening Veloq lets it go on.

| Exit | Means |
|---|---|
| 0 | Done, or nothing to send |
| 1 | An error, as text on standard error, or as an `error` event on standard output with `--json` |
| 2 | An import was declined, or stored nothing |

To the phone, the command's link is listed as `veloq-link-example`.
