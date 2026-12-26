---
title: La commande veloq
description: Chaque sous-commande de veloq, les options qu'elles partagent, comment elle écrit pour les scripts, ses codes de sortie, et où elle garde son appairage.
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

`veloq` est une commande pour un ordinateur lié à ton téléphone. Elle fait ce que fait la page Connect, depuis un terminal, donc elle peut vivre dans un script. La bibliothèque reste sur le téléphone, et chaque commande demande ce dont elle a besoin.

{{diagram import-from-a-folder}}

## Lier

`veloq pair` affiche un code QR dans le terminal. Ouvre **{{label remoteLink.title}}** sur le téléphone et scanne-le dans les {{fact link.pairingSeconds}} secondes. Le téléphone te demande ce que l'ordinateur peut faire avant que quoi que ce soit soit partagé.

{{walk settings-linked-devices}}

`--scope` liste ce qu'il faut demander en plus de la lecture, parmi `read`, `import`, `edit` et `delete`. Sans lui, la commande demande `import`, et la lecture est toujours ajoutée.

L'appairage est gardé dans un fichier, un téléphone par fichier. Appairer de nouveau le remplace. `--state` nomme un autre fichier, donc deux téléphones demandent deux fichiers d'état. `veloq agent --pair` garde l'appairage de l'agent dans un fichier à lui, à côté de celui-ci. Une liaison expire après {{fact link.idleDays}} jours sans connexion, et chaque connexion la renouvelle.

## Les sous-commandes

| Commande | Ce qu'elle fait |
|---|---|
| `veloq pair` | Lie cet ordinateur à un téléphone. |
| `veloq phones` | Liste les téléphones qui annoncent la liaison sur ce réseau, et celui qui est appairé. `--listen` fixe le nombre de secondes d'écoute. |
| `veloq import PATH...` | Parcourt les chemins, envoie ce qui manque au téléphone, montre l'aperçu du téléphone et demande. |
| `veloq export --form FORM DIR` | Écrit la bibliothèque dans un dossier. |
| `veloq get METHOD [JSON]` | Demande une lecture au téléphone. Une méthode qui écrit est refusée. |
| `veloq call METHOD [JSON]` | Appelle n'importe quelle méthode, lectures et écritures. |
| `veloq methods` | Liste chaque méthode, le droit qu'elle demande et ce qu'elle fait. |
| `veloq dash` | Le [tableau de bord du terminal](../the-terminal-dashboard/). |
| `veloq agent` | Un [serveur pour un agent](../giving-an-agent-your-library/), qui ne fait que lire. `--pair` lie d'abord l'agent. |
| `veloq connect` | Sert la page Connect depuis cet ordinateur. |
| `veloq relay` | Lance [un relais à toi](../../../connect/advanced/running-your-own-relay/). |

`veloq --help` et `veloq SUBCOMMAND --help` listent chaque option.

### Les options que toutes les commandes partagent

`--json` écrit un objet JSON par ligne, `--phone ADDR:PORT` donne l'adresse directe du téléphone (ou `VELOQ_LINK_PHONE`) à essayer avant le relais, `--relay` et `--stun` nomment un relais ou un serveur STUN à toi, `--direct-only` n'utilise jamais le relais, `--state` nomme le fichier d'appairage, et `--wait-limit` fixe le nombre de secondes d'attente du retour du téléphone. Sans `--wait-limit`, la commande attend indéfiniment.

## Importer

`veloq import` prend des dossiers, des fichiers et des archives de fichiers FIT, GPX et TCX. Elle demande au téléphone quels fichiers il détient déjà et n'envoie que le reste. Le téléphone les analyse et montre un aperçu, que tu confirmes, ou que `--yes` confirme pour toi. Le téléphone doit être ouvert et déverrouillé pour que les activités arrivent.

`veloq import --watch --yes DIR` continue de tourner et importe chaque fichier qui apparaît ou change, sans aperçu, donc il lui faut `--yes`. Un fichier compte une fois que sa taille et son heure sont restées identiques pendant `--settle` secondes (2 par défaut), et les dossiers sont relistés toutes les `--rescan` secondes (10 par défaut) pour les disques qui n'envoient pas de notification de changement. Chaque fichier finit comme sent, held, duplicate, unreadable, rejected ou waiting.

## Exporter

`veloq export` écrit `fit`, `gpx`, `table` ou `decrypted`, ce qui correspond aux fichiers FIT, aux fichiers GPX, au tableau des activités et à l'archive ouverte de la page Connect. Il n'a pas de forme scellée, alors que la page et Python en ont une. `--since` et `--until` prennent un jour au format `YYYY-MM-DD`, lu comme l'heure du mur où l'activité a été enregistrée et non décalé par le fuseau de cet ordinateur, ou des secondes sur cette même horloge, et `--sports` prend des familles de sports parmi Ride, Winter, Run, Water, Foot, Strength et Other.

## Sortie et codes de sortie

La progression va sur l'erreur standard et les résultats sur la sortie standard. Avec `--json`, chaque ligne est un événement : `scanned`, `sending`, `building`, `reading`, `importing`, `waiting`, `resumed`, `preview`, `declined`, `imported`, `watched` ou `exported`. Un événement `waiting` dit pourquoi : `background`, `dropped`, `silent` ou `locked`. `locked` est une écriture pendant que le téléphone n'est pas devant toi, et ouvrir Veloq la laisse continuer.

| Sortie | Signifie |
|---|---|
| 0 | Terminé, ou rien à envoyer |
| 1 | Une erreur, en texte sur l'erreur standard, ou en événement `error` sur la sortie standard avec `--json` |
| 2 | Un import a été refusé, ou n'a rien stocké |

Pour le téléphone, la liaison de la commande est listée sous le nom `veloq-link-example`.
