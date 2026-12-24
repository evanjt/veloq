---
title: Opdrachtregel en scripts
description: Het commando veloq, zijn dashboard in de terminal, de agentserver, het Python-pakket en de koppelings-API, en het detail eronder.
sidebar:
  order: 7
translatedFrom: e3de702ccbe93e041894c0beb3abea0d9d902106
claims:
  - says: The veloq command, the Python package and the Connect page all ask the phone over the same encrypted link, and no method deletes an activity.
    proof: web/connect/methods.json
  - says: The veloq command and the Python package are built in the tree but not yet published to a package index.
    proof: web/connect/linkPublished.json
---

Het commando `veloq` en het Python-pakket bereiken de bibliotheek op je telefoon zoals de pagina Connect dat doet: over één versleuteld kanaal tussen de twee apparaten, zonder account en zonder kopie op een Veloq-server. Dit onderwerp is het detail eronder.

Geen van beide is al gepubliceerd in een pakketindex, dus deze pagina's geven geen installatieregel. Beide worden gebouwd uit de Veloq-broncode.

## De details

- [Het commando veloq](advanced/the-veloq-command/)
- [Het dashboard in de terminal](advanced/the-terminal-dashboard/)
- [Een agent je bibliotheek geven](advanced/giving-an-agent-your-library/)
- [Scripts in Python en een shell](advanced/scripts-in-python-and-a-shell/)
- [De koppelings-API](advanced/the-link-api/)
