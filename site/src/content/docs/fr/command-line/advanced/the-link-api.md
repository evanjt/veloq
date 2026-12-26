---
title: L'API de la liaison
description: Comment les méthodes du téléphone sont nommées et autorisées, les versions du protocole, les limites d'une connexion, les erreurs possibles d'un appel, et ce que la liaison ne propose pas.
sidebar:
  order: 5
translatedFrom: 29dd3e1fa09587a6532617d669453de0e9e3a1fb
claims:
  - says: Every method has a name, a right it needs, whether it writes, and a description, and the table is generated from the engine's.
    proof: web/connect/methods.json
  - says: The generated schema files are produced from the engine's table of methods.
    proof: scripts/generate-link-schema.mjs
  - says: The phone and a client each name a range of protocol versions in link.hello and speak the highest both hold.
    proof: modules/veloqrs/rust/veloq-link/src/request.rs
  - says: Replies are binary frames from protocol version 3.
    proof: modules/veloqrs/rust/veloq-link/src/request.rs#FRAMED_FROM
  - says: A frame carries up to 16 KiB behind a 10-byte header, and a reply over a size is gzipped first.
    proof: modules/veloqrs/rust/veloq-link/src/frames.rs
  - says: A connection holds sixteen asks outstanding and answers busy to the next.
    proof: modules/veloqrs/rust/veloq-link/src/request.rs#MAX_OUTSTANDING
  - says: An export is read at most 1 MiB at a time.
    proof: modules/veloqrs/rust/veloq-link/src/request.rs#EXPORT_READ_BYTES
  - says: A list answers at most 100 rows a page.
    proof: modules/veloqrs/rust/veloqrs/src/remote/protocol/params.rs#MAX_PAGE
  - says: A request on a device that holds no link is refused as not linked.
    proof: modules/veloqrs/rust/veloqrs/src/remote/scope.rs
  - says: A call for a right the device was not given is refused as not permitted, naming the missing right.
    proof: modules/veloqrs/rust/veloqrs/src/remote/tests/scope.rs
  - says: A write while the phone is locked answers phone locked.
    proof: modules/veloqrs/rust/veloqrs/src/remote/service.rs#PHONE_LOCKED
  - says: A device always holds the read right, and the athlete adds edit, import and delete.
    proof: modules/veloqrs/rust/veloqrs/src/remote/scope.rs
  - says: A pairing with no common protocol version is answered version.
    proof: modules/veloqrs/rust/veloq-link/src/request.rs#VERSION
  - says: A method the phone does not have is answered unknown method.
    proof: modules/veloqrs/rust/veloqrs/src/remote/pairing.rs
  - says: A request with an id a frame cannot carry is refused as bad id.
    proof: modules/veloqrs/rust/veloq-link/src/request.rs#BAD_ID
---

Tout ce que font la page Connect, la commande `veloq` et le paquet Python est un appel à une méthode nommée sur le téléphone. Cette page dit ce qu'un auteur de script doit savoir sur ces appels. Ce n'est pas une interface web : le téléphone n'offre aucune adresse où envoyer une requête.

## Pas d'adresse web

Il n'y a ni interface HTTP ou REST, ni serveur sur ton ordinateur qui détienne tes données. Un script atteint le téléphone par la [commande `veloq`](../the-veloq-command/), le [paquet Python](../scripts-in-python-and-a-shell/) ou le client Rust, qui tiennent chacun la liaison chiffrée décrite dans [ce que la liaison envoie](../../../connect/advanced/what-the-link-sends/).

## Méthodes

Une méthode a un nom comme `feed.page`, le droit qu'elle demande, une indication si elle écrit, et une description. `veloq methods` liste chaque méthode d'un téléphone avec son droit, et `veloq get METHOD '{"limit":5}'` et `veloq call` en lancent une avec ses paramètres en JSON.

Le moteur possède la table. La liste des méthodes, les types TypeScript et le schéma JSON en sont générés, donc une méthode ajoutée au moteur apparaît dans les trois.

Chaque appel demande l'un de quatre droits, que l'athlète accorde à l'appairage :

| Droit | Permet à un appareil de |
|---|---|
| read | Faire toutes les lectures et exporter la bibliothèque. Un appareil l'a toujours |
| edit | Renommer, exclure, changer les réglages et modifier les sections |
| import | Faire entrer des fichiers d'activité |
| delete | Supprimer une section, une séance de renforcement, ou une étiquette de toutes les activités |

Aucune méthode ne supprime une activité.

## Versions du protocole

Le téléphone et un client nomment chacun, dans `link.hello`, qui est envoyé en premier, la version la plus récente et la plus ancienne qu'ils parlent, et échangent à la plus haute que les deux détiennent. La version actuelle est {{fact link.protocol}}, et la plus ancienne que le téléphone comprenne encore est {{fact link.oldestProtocol}}. Un client plus ancien que la plus ancienne du téléphone, ou un téléphone plus ancien que celle du client, reçoit l'invitation à se mettre à jour.

À partir de la version 3, une réponse est un ensemble de trames binaires : chacune porte jusqu'à 16 KiB derrière un en-tête de 10 octets, et une longue réponse est compressée en gzip avant d'être découpée.

## Limites

- Une connexion tient {{fact link.asksOutstanding}} demandes en attente. La suivante reçoit la réponse `busy` et n'est pas exécutée.
- Une liste répond au plus {{fact link.pageRows}} lignes par page. Demande la page suivante pour continuer la lecture.
- Un export est lu au plus 1 MiB à la fois.

## Erreurs

| La réponse | Signifie |
|---|---|
| `not linked` | Le téléphone n'a aucune liaison pour cet appareil, ou la liaison a pris fin |
| `not permitted: this device has no X scope` | L'appel demande un droit que l'appareil n'a pas reçu |
| `phone locked` | Une écriture, alors que Veloq n'est pas devant toi sur le téléphone |
| `unknown method: NAME` | Le téléphone n'a aucune méthode de ce nom |
| `busy` | {{fact link.asksOutstanding}} demandes étaient déjà en attente |
| `bad id` | L'identifiant de la requête est de ceux qu'une trame ne peut pas porter |
| `version` | Les deux bouts n'ont aucune version de protocole en commun |
