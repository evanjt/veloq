---
title: Der Befehl veloq
description: Alle Unterbefehle von veloq, die gemeinsamen Flags, wie er für Skripte ausgibt, seine Exit-Codes und wo er seine Verknüpfung ablegt.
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
`veloq` ist ein Befehl für einen Computer, der mit deinem Telefon verknüpft ist. Er tut, was die Connect-Seite tut, nur aus einem Terminal, sodass er in einem Skript stehen kann. Die Bibliothek bleibt auf dem Telefon, und jeder Befehl fragt nach dem, was er braucht.

{{diagram import-from-a-folder}}

## Verknüpfen

`veloq pair` zeigt einen QR-Code im Terminal. Öffne auf dem Telefon **{{label remoteLink.title}}** und scanne ihn innerhalb von {{fact link.pairingSeconds}} Sekunden. Das Telefon fragt, was der Computer darf, bevor irgendetwas geteilt wird.

{{walk settings-linked-devices}}

`--scope` listet auf, worum außer dem Lesen gebeten wird, aus `read`, `import`, `edit` und `delete`. Ohne diese Angabe bittet der Befehl um `import`, und Lesen kommt immer dazu.

Die Verknüpfung wird in einer Datei abgelegt, ein Telefon pro Datei. Erneutes Verknüpfen ersetzt sie. `--state` nennt eine andere Datei, zwei Telefone brauchen also zwei Zustandsdateien. `veloq agent --pair` legt die Verknüpfung des Agenten in einer eigenen Datei neben dieser ab. Ein Link läuft nach {{fact link.idleDays}} Tagen ohne Verbindung ab, und jede Verbindung erneuert ihn.

## Die Unterbefehle

| Befehl | Was er tut |
|---|---|
| `veloq pair` | Verknüpft diesen Computer mit einem Telefon. |
| `veloq phones` | Listet die Telefone, die den Link in diesem Netzwerk ankündigen, und das verknüpfte. `--listen` legt fest, wie viele Sekunden gelauscht wird. |
| `veloq import PATH...` | Durchsucht die Pfade, sendet, was dem Telefon fehlt, zeigt die Vorschau des Telefons und fragt nach. |
| `veloq export --form FORM DIR` | Schreibt die Bibliothek in einen Ordner. |
| `veloq get METHOD [JSON]` | Fragt das Telefon nach einem Lesezugriff. Eine Methode, die schreibt, wird abgelehnt. |
| `veloq call METHOD [JSON]` | Ruft jede Methode auf, lesend und schreibend. |
| `veloq methods` | Listet jede Methode, das Recht, das sie braucht, und was sie tut. |
| `veloq dash` | Das [Terminal-Dashboard](../the-terminal-dashboard/). |
| `veloq agent` | Ein [Server für einen Agenten](../giving-an-agent-your-library/), der nur liest. `--pair` verknüpft zuerst den Agenten. |
| `veloq connect` | Stellt die Connect-Seite von diesem Computer aus bereit. |
| `veloq relay` | Betreibt [ein eigenes Relay](../../../connect/advanced/running-your-own-relay/). |

`veloq --help` und `veloq SUBCOMMAND --help` listen jedes Flag auf.

### Flags, die jeder Befehl teilt

`--json` gibt ein JSON-Objekt pro Zeile aus, `--phone ADDR:PORT` gibt die direkte Adresse des Telefons an (oder `VELOQ_LINK_PHONE`), die vor dem Relay versucht wird, `--relay` und `--stun` nennen ein eigenes Relay oder einen eigenen STUN-Server, `--direct-only` nutzt nie das Relay, `--state` nennt die Verknüpfungsdatei, und `--wait-limit` legt fest, wie viele Sekunden auf die Rückkehr des Telefons gewartet wird. Ohne `--wait-limit` wartet der Befehl für immer.

## Importieren

`veloq import` nimmt Ordner, Dateien und Archive mit FIT-, GPX- und TCX-Dateien. Er fragt das Telefon, welche Dateien es schon hat, und sendet nur den Rest. Das Telefon durchsucht sie und zeigt eine Vorschau, die du bestätigst, oder `--yes` bestätigt für dich. Das Telefon muss geöffnet und entsperrt sein, damit Aktivitäten ankommen.

`veloq import --watch --yes DIR` läuft weiter und importiert jede Datei, die erscheint oder sich ändert, ohne Vorschau, deshalb braucht es `--yes`. Eine Datei zählt, sobald ihre Größe und Zeit `--settle` Sekunden lang gleich geblieben sind (standardmäßig 2), und die Ordner werden alle `--rescan` Sekunden neu aufgelistet (standardmäßig 10), für Laufwerke, die keine Änderungsmeldungen senden. Jede Datei endet als sent, held, duplicate, unreadable, rejected oder waiting.

## Exportieren

`veloq export` schreibt `fit`, `gpx`, `table` oder `decrypted`, passend zu FIT-Dateien, GPX-Dateien, Aktivitätstabelle und Offenes Archiv der Connect-Seite. Eine versiegelte Form gibt es nicht, die die Seite und Python haben. `--since` und `--until` nehmen einen Tag als `YYYY-MM-DD`, gelesen als die Uhrzeit vor Ort, zu der die Aktivität aufgezeichnet wurde, und nicht in die Zeitzone dieses Computers verschoben, oder Sekunden auf derselben Uhr, und `--sports` nimmt Sportfamilien aus Ride, Winter, Run, Water, Foot, Strength und Other.

## Ausgabe und Exit-Codes

Der Fortschritt geht an die Standardfehlerausgabe und die Ergebnisse an die Standardausgabe. Mit `--json` ist jede Zeile ein Ereignis: `scanned`, `sending`, `building`, `reading`, `importing`, `waiting`, `resumed`, `preview`, `declined`, `imported`, `watched` oder `exported`. Ein `waiting`-Ereignis sagt, warum: `background`, `dropped`, `silent` oder `locked`. `locked` ist ein Schreibzugriff, während das Telefon nicht vor dir geöffnet ist, und wenn du Veloq öffnest, geht es weiter.

| Exit | Bedeutet |
|---|---|
| 0 | Fertig, oder nichts zu senden |
| 1 | Ein Fehler, als Text auf der Standardfehlerausgabe, oder mit `--json` als `error`-Ereignis auf der Standardausgabe |
| 2 | Ein Import wurde abgelehnt oder hat nichts gespeichert |

Für das Telefon steht der Link des Befehls als `veloq-link-example` in der Liste.
