---
title: La API del enlace
description: Cómo se nombran y se permiten los métodos del teléfono, las versiones del protocolo, los límites de una conexión, los errores que puede devolver una llamada y lo que el enlace no ofrece.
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

Todo lo que hacen la página de Connect, el comando `veloq` y el paquete de Python es una llamada a un método con nombre en el teléfono. Esta página es lo que necesita saber quien escribe un script sobre esas llamadas. No es una interfaz web: el teléfono no ofrece ninguna dirección a la que enviar una petición.

## Sin dirección web

No hay interfaz HTTP ni REST, ni un servidor en tu ordenador que guarde tus datos. Un script llega al teléfono por el [comando `veloq`](../the-veloq-command/), el [paquete de Python](../scripts-in-python-and-a-shell/) o el cliente de Rust, y cada uno mantiene el enlace cifrado que describe [qué envía el vínculo](../../../connect/advanced/what-the-link-sends/).

## Métodos

Un método tiene un nombre como `feed.page`, el permiso que necesita, si escribe, y una descripción. `veloq methods` lista todos los métodos de un teléfono con su permiso, y `veloq get METHOD '{"limit":5}'` y `veloq call` ejecutan uno con sus parámetros como JSON.

El motor es dueño de la tabla. La lista de métodos, los tipos de TypeScript y el esquema JSON se generan a partir de ella, así que un método añadido en el motor aparece en los tres.

Cada llamada necesita uno de cuatro permisos, que el atleta concede al vincular:

| Permiso | Deja a un dispositivo |
|---|---|
| read | Hacer cualquier lectura y exportar la biblioteca. Un dispositivo siempre lo tiene |
| edit | Renombrar, excluir, cambiar ajustes y editar secciones |
| import | Traer archivos de actividad |
| delete | Quitar una sección, un entrenamiento de fuerza o una etiqueta de todas las actividades |

Ningún método borra una actividad.

## Versiones del protocolo

El teléfono y un cliente nombran en `link.hello`, que se envía primero, las versiones más nueva y más antigua que hablan, y se entienden en la más alta que ambos tienen. La versión actual es {{fact link.protocol}}, y la más antigua que el teléfono todavía responde es {{fact link.oldestProtocol}}. A un cliente más antiguo que la más antigua del teléfono, o a un teléfono más antiguo que el cliente, se le dice que actualice.

Desde la versión 3 una respuesta es un conjunto de tramas binarias: cada una lleva hasta 16 KiB tras una cabecera de 10 bytes, y una respuesta larga se comprime con gzip antes de cortarse.

## Límites

- Una conexión admite {{fact link.asksOutstanding}} peticiones pendientes. A la siguiente se responde con `busy` y no se ejecuta.
- Una lista responde como máximo {{fact link.pageRows}} filas por página. Pide la página siguiente para seguir leyendo.
- Una exportación se lee como máximo de a 1 MiB.

## Errores

| La respuesta | Significa |
|---|---|
| `not linked` | El teléfono no tiene ningún vínculo para este dispositivo, o el vínculo se terminó |
| `not permitted: this device has no X scope` | La llamada necesita un permiso que no se dio al dispositivo |
| `phone locked` | Una escritura, mientras Veloq no está al frente en el teléfono |
| `unknown method: NAME` | El teléfono no tiene ningún método con ese nombre |
| `busy` | Ya había {{fact link.asksOutstanding}} peticiones pendientes |
| `bad id` | El id de la petición es uno que una trama no puede llevar |
| `version` | Los dos extremos no comparten ninguna versión del protocolo |
