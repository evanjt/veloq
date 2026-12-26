---
title: Faire tourner ton propre relais
description: Comment présenter ton téléphone et un ordinateur par un relais que tu fais tourner, ce que ça change, et ce qui reste chez Veloq.
sidebar:
  order: 4
translatedFrom: d2b37f0fb4bffa0309506bf390410a5026465601
claims:
  - says: A relay introduces the two devices and carries no library data.
    proof: src/i18n/locales/en-GB.json#relayHint
  - says: veloq relay listens on every network address of the computer, on a port set by its listen flag.
    proof: modules/veloqrs/rust/veloq-cli/src/args.rs#RELAY_LISTEN
  - says: A relay address is a ws or wss address with a host and a path ending in a slash.
    proof: modules/veloqrs/rust/veloq-link/src/endpoints.rs
  - says: An invitation carries the relay choice to the phone so both ends meet at the same place.
    proof: modules/veloqrs/rust/veloq-link/src/endpoints.rs
  - says: veloq relay serves wss when given a PEM certificate chain and key, and refuses one without the other.
    proof: modules/veloqrs/rust/veloq-cli/src/args.rs#RelayCli
  - says: The phone's Relay address and STUN server fields are under Advanced on the Linked devices screen, and a blank field returns to Veloq's.
    proof: src/i18n/locales/en-GB.json#relayHint
  - says: The phone checks a relay address it is given and says whether it answered.
    proof: src/i18n/locales/en-GB.json#relayAnswered
  - says: veloq connect serves the Connect page from the computer itself, on a port that stays the same between runs, and the browser keeps its pairing per address.
    proof: modules/veloqrs/rust/veloq-cli/src/serve.rs#DEFAULT_PORT
  - says: The command's relay has no wake route, and the phone registers wakes only with Veloq's own helper server.
    proof: modules/veloqrs/rust/veloq-link/src/relay.rs
  - says: Veloq's helper server answers wake requests only for the origins it lists.
    proof: oauth-proxy/src/link/wake.ts#WAKE_ORIGINS
  - says: Each release attaches a zip of the Connect page to host elsewhere.
    proof: .github/workflows/release.yml
---

Le relais de Veloq, à `{{fact hosts.relay}}`, est un assistant qui présente ton téléphone et un ordinateur l'un à l'autre. Il voit les messages de mise en place et les adresses des deux bouts pendant qu'ils se rencontrent, puis il s'efface, et ta bibliothèque n'y passe jamais. Si tu préfères ne pas l'utiliser, même pour cela, tu peux faire tourner le tien.

## Ce que fait un relais

Il fait passer des messages de mise en place entre deux appareils, et rien d'autre. Un relais ne transporte aucune donnée de bibliothèque. Si les deux appareils ne trouvent pas de chemin direct une fois présentés, la liaison échoue.

## En lancer un

Sur un ordinateur que les deux appareils peuvent joindre, lance :

```
veloq relay
```

Il affiche l'adresse à donner au téléphone, terminée par une barre oblique. `--listen` choisit l'adresse et le port d'écoute, et sans lui le relais prend toutes les adresses réseau de l'ordinateur sur le port 8787.

Pour joindre le relais en TLS sans second programme, donne-lui une chaîne de certificats et sa clé, deux fichiers PEM :

```
veloq relay --cert chain.pem --key key.pem
```

Il sert alors `wss` sur le même port, et donne au téléphone une adresse `wss://` à saisir avec un nom pour lequel le certificat est émis. Donner l'un des deux sans l'autre est refusé. Le relais ne renouvelle ni ne récupère les certificats, donc redémarre-le après avoir remplacé les fichiers.

Sur le téléphone, ouvre **{{label remoteLink.title}}**, puis **{{label remoteLink.advancedTitle}}**, et saisis l'adresse dans **{{label remoteLink.relayLabel}}**. Le téléphone la vérifie et dit **{{label remoteLink.relayAnswered}}** ou **{{label remoteLink.relayNoAnswer}}** Un champ vide revient au relais de Veloq. **{{label remoteLink.stunLabel}}** marche de la même façon pour le serveur STUN, sous la forme `host:port`.

{{walk settings-linked-devices}}

Une invitation emporte avec elle le choix de relais du téléphone, donc les deux bouts se retrouvent au même endroit. Un ordinateur qui nomme un relais pour lui-même, avec `veloq pair --relay`, le dit au téléphone de la même façon.

## Servir la page toi-même

La page Connect est un ensemble de fichiers statiques, et tu peux aussi les servir toi-même.

`veloq connect` sert la page depuis ton ordinateur et l'ouvre dans un navigateur. La page est celle avec laquelle la commande a été compilée. Le port reste à {{fact connect.port}} sauf si tu en donnes un autre, parce qu'un navigateur garde son appairage pour chaque adresse et qu'un port qui changerait repartirait non appairé à chaque fois. Une page servie depuis ta propre adresse est une liaison à part, distincte de celle que tu as faite sur `veloq.fit/connect`. Si tu ne veux pas charger une page web depuis un hôte à chaque visite, cette copie est le bon choix : elle ne change que lorsque tu installes une nouvelle version de la commande.

Chaque version joint aussi la page sous forme de zip, pour que tu puisses l'héberger sur un serveur à toi. Le workflow de publication atteste chaque fichier qu'il joint, donc `gh attestation verify <file> --repo <owner>/<repo>` vérifie un téléchargement. Une copie compilée avec `cargo install` depuis le registre des crates n'est pas attestée.

## Ce qui reste chez le serveur d'assistance de Veloq

Deux choses ne passent pas à ton relais.

- **Les réveils.** Un relais à toi présente les appareils, et n'a aucune route pour un réveil. Le téléphone n'enregistre son réveil qu'auprès du serveur d'assistance de Veloq, qui ne répond aux demandes de réveil que pour les origines qu'il liste. Il répond aux réveils pour sa propre page et pour `veloq connect` sur son port par défaut, à `127.0.0.1` ou `localhost`. Une page sur toute autre origine, y compris cette copie sur un port que tu as choisi, ne peut pas réveiller un Veloq fermé, et ne lit que tant que l'appli est ouverte sur le téléphone. [Ce que la liaison envoie](../what-the-link-sends/) explique comment les réveils marchent.
- **Une page en https.** Une page chargée en adresse sécurisée ne peut ouvrir que des sockets sécurisés, donc donne à une telle page un relais à une adresse `wss`, en lançant `veloq relay` avec `--cert` et `--key`, ou avec un proxy TLS devant lui.

Un relais que tu fais tourner n'est privé que dans la mesure où l'est la machine qui l'héberge, et il peut lire les messages de mise en place, qui nomment les adresses des deux bouts. Il ne peut pas lire la bibliothèque, parce que le canal est chiffré entre les deux appareils.
