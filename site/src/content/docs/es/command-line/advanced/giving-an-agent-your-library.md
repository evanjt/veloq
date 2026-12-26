---
title: Darle tu biblioteca a un agente
description: Qué le sirve veloq agent a un agente de IA, las ocho lecturas que ofrece y adónde va lo que el agente lee.
sidebar:
  order: 3
translatedFrom: 5c7a57acb6385ccb9301561f52df9b4e1f7e81f9
claims:
  - says: veloq agent is a Model Context Protocol server on standard input and output, and it only reads.
    proof: modules/veloqrs/rust/veloq-cli/src/agent.rs
  - says: The server speaks the protocol version 2024-11-05.
    proof: modules/veloqrs/rust/veloq-link-client/src/mcp.rs
  - says: The server offers eight tools, library, activities, activity, activity_detail, this_week, daily_load, wellness and best_efforts.
    proof: modules/veloqrs/rust/veloq-link-client/src/tools.rs
  - says: The activities tool returns at most twenty activities.
    proof: modules/veloqrs/rust/veloq-link-client/src/tools.rs#MAX_ACTIVITIES
  - says: The daily_load tool takes 1 to 365 days.
    proof: modules/veloqrs/rust/veloq-link-client/src/tools.rs
  - says: The agent asks the phone to let it read alone, and it refuses to serve a pairing that holds more.
    proof: modules/veloqrs/rust/veloq-cli/src/link.rs#load_agent
  - says: The agent names itself to the phone as veloq agent on this computer.
    proof: modules/veloqrs/rust/veloq-cli/src/link.rs#AGENT_PRODUCT
  - says: The agent keeps its pairing in agent-pairing.json, beside the command's pairing.
    proof: modules/veloqrs/rust/veloq-cli/src/link.rs#agent_path
---

`veloq agent` sirve tu biblioteca a un agente de IA como un servidor del Model Context Protocol. El agente lo arranca como subproceso y habla con él por la entrada y la salida estándar. El servidor le pide cada respuesta a tu teléfono, y solo lee.

Primero vincula al agente con `veloq agent --pair`. Muestra un código QR, como `veloq pair`, y le pide al teléfono permiso solo de lectura. La vinculación del agente se guarda aparte de la del comando, así que el teléfono las lista por separado. El servidor usa esa vinculación, y el teléfono tiene que estar abierto para responder.

## Qué ofrece

| Herramienta | Qué devuelve |
|---|---|
| `library` | Lo que contiene la biblioteca |
| `activities` | Una lista de como máximo {{fact agent.activities}} actividades |
| `activity` | Una actividad |
| `activity_detail` | El detalle de una actividad |
| `this_week` | Las cifras de esta semana |
| `daily_load` | La carga de cada día, de 1 a 365 días |
| `wellness` | Valores de bienestar |
| `best_efforts` | Los mejores esfuerzos |

El servidor habla la versión 2024-11-05 del protocolo. No tiene ninguna herramienta que cambie la biblioteca, así que un agente no puede editar, importar ni borrar a través de él.

## Qué lo limita

El límite es el teléfono. Le da al agente solo lectura, así que rechaza cualquier escritura que venga de la vinculación del agente. El servidor tampoco arranca con una vinculación que tenga más que lectura.

Un agente que puede ejecutar comandos puede ejecutar `veloq` con otra vinculación guardada en el mismo ordenador. El teléfono ve esas peticiones como venidas de esa vinculación, no del agente. Dale una shell a un agente solo en un ordenador donde confíes en que use cada vinculación guardada ahí.

## Adónde van las respuestas

Lo que el agente lee va adonde ese agente lo envíe. Si el agente corre en un servicio, lo que lee de tu biblioteca se envía a ese servicio. El teléfono no puede ver qué pasa con una respuesta una vez que sale. Vincula un agente con eso en mente, y quita el vínculo en **{{label remoteLink.title}}** cuando termines.

El teléfono lista al agente como veloq agent en este ordenador, aparte del comando. En **{{label remoteLink.title}}** puedes quitarlo solo a él.
