---
title: Línea de comandos y scripts
description: El comando veloq, su panel de terminal, el servidor para agentes, el paquete de Python y la API del enlace, y el detalle que hay debajo.
sidebar:
  order: 7
translatedFrom: e3de702ccbe93e041894c0beb3abea0d9d902106
claims:
  - says: The veloq command, the Python package and the Connect page all ask the phone over the same encrypted link, and no method deletes an activity.
    proof: web/connect/methods.json
  - says: The veloq command and the Python package are built in the tree but not yet published to a package index.
    proof: web/connect/linkPublished.json
---

El comando `veloq` y el paquete de Python llegan a la biblioteca de tu teléfono igual que la página Connect: por un solo canal cifrado entre los dos dispositivos, sin cuenta y sin copia en un servidor de Veloq. Este tema es el detalle que hay debajo.

Ninguno está publicado todavía en un índice de paquetes, así que estas páginas no dan una línea de instalación. Ambos se compilan desde el código fuente de Veloq.

## El detalle

- [El comando veloq](advanced/the-veloq-command/)
- [El panel de terminal](advanced/the-terminal-dashboard/)
- [Darle tu biblioteca a un agente](advanced/giving-an-agent-your-library/)
- [Scripts en Python y en shell](advanced/scripts-in-python-and-a-shell/)
- [La API del enlace](advanced/the-link-api/)
