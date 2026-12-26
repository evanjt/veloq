---
title: Riga di comando e script
description: Il comando veloq, la sua dashboard da terminale, il server per agenti, il pacchetto Python, l'API del collegamento e i dettagli sotto.
sidebar:
  order: 7
translatedFrom: e3de702ccbe93e041894c0beb3abea0d9d902106
claims:
  - says: The veloq command, the Python package and the Connect page all ask the phone over the same encrypted link, and no method deletes an activity.
    proof: web/connect/methods.json
  - says: The veloq command and the Python package are built in the tree but not yet published to a package index.
    proof: web/connect/linkPublished.json
---

Il comando `veloq` e il pacchetto Python raggiungono la libreria sul tuo telefono come fa la pagina Connect: su un unico canale cifrato tra i due dispositivi, senza account e senza copie su un server di Veloq. Questo argomento è il dettaglio sotto di loro.

Nessuno dei due è ancora pubblicato su un indice di pacchetti, quindi queste pagine non danno una riga di installazione. Entrambi si compilano dal sorgente di Veloq.

## Il dettaglio

- [Il comando veloq](advanced/the-veloq-command/)
- [La dashboard da terminale](advanced/the-terminal-dashboard/)
- [Dare la tua libreria a un agente](advanced/giving-an-agent-your-library/)
- [Script in Python e in shell](advanced/scripts-in-python-and-a-shell/)
- [L'API del collegamento](advanced/the-link-api/)
