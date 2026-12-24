---
title: Kommandozeile und Skripte
description: Der Befehl veloq, sein Terminal-Dashboard, der Agent-Server, das Python-Paket und die Link-API, dazu die Details darunter.
sidebar:
  order: 7
translatedFrom: e3de702ccbe93e041894c0beb3abea0d9d902106
claims:
  - says: The veloq command, the Python package and the Connect page all ask the phone over the same encrypted link, and no method deletes an activity.
    proof: web/connect/methods.json
  - says: The veloq command and the Python package are built in the tree but not yet published to a package index.
    proof: web/connect/linkPublished.json
---

Der Befehl `veloq` und das Python-Paket erreichen die Bibliothek auf deinem Telefon so wie die Connect-Seite: über einen verschlüsselten Kanal zwischen den beiden Geräten, ohne Konto und ohne Kopie auf einem Veloq-Server. Dieses Thema ist das Detail darunter.

Keines von beiden ist bisher in einem Paketindex veröffentlicht, deshalb geben diese Seiten keine Installationszeile an. Beide werden aus dem Veloq-Quellcode gebaut.

## Die Details

- [Der Befehl veloq](advanced/the-veloq-command/)
- [Das Terminal-Dashboard](advanced/the-terminal-dashboard/)
- [Einem Agenten deine Bibliothek geben](advanced/giving-an-agent-your-library/)
- [Skripte in Python und in einer Shell](advanced/scripts-in-python-and-a-shell/)
- [Die Link-API](advanced/the-link-api/)
