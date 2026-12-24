---
title: Ligne de commande et scripts
description: La commande veloq, son tableau de bord dans le terminal, le serveur d'agent, le paquet Python et l'API du lien, et le détail qui se trouve dessous.
sidebar:
  order: 7
translatedFrom: e3de702ccbe93e041894c0beb3abea0d9d902106
claims:
  - says: The veloq command, the Python package and the Connect page all ask the phone over the same encrypted link, and no method deletes an activity.
    proof: web/connect/methods.json
  - says: The veloq command and the Python package are built in the tree but not yet published to a package index.
    proof: web/connect/linkPublished.json
---

La commande `veloq` et le paquet Python accèdent à la bibliothèque de ton téléphone comme le fait la page Connect : par un seul canal chiffré entre les deux appareils, sans compte et sans copie sur un serveur Veloq. Cette rubrique donne le détail qui se trouve dessous.

Aucun des deux n'est encore publié sur un index de paquets, donc ces pages ne donnent pas de ligne d'installation. Les deux se compilent à partir des sources de Veloq.

## Le détail

- [La commande veloq](advanced/the-veloq-command/)
- [Le tableau de bord du terminal](advanced/the-terminal-dashboard/)
- [Donner ta bibliothèque à un agent](advanced/giving-an-agent-your-library/)
- [Scripts en Python et en shell](advanced/scripts-in-python-and-a-shell/)
- [L'API du lien](advanced/the-link-api/)
