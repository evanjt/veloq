---
title: El comando veloq
description: Cada subcomando de veloq, las opciones que comparten, cómo imprime para los scripts, sus códigos de salida y dónde guarda su vinculación.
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

`veloq` es un comando para un ordenador vinculado a tu teléfono. Hace lo que hace la página de Connect, desde una terminal, así que puede ir dentro de un script. La biblioteca se queda en el teléfono, y cada comando pide lo que necesita.

{{diagram import-from-a-folder}}

## Vincular

`veloq pair` muestra un código QR en la terminal. Abre **{{label remoteLink.title}}** en el teléfono y escanéalo en {{fact link.pairingSeconds}} segundos. El teléfono pregunta qué puede hacer el ordenador antes de compartir nada.

{{walk settings-linked-devices}}

`--scope` lista qué pedir además de la lectura, entre `read`, `import`, `edit` y `delete`. Sin él el comando pide `import`, y la lectura siempre se añade.

La vinculación se guarda en un archivo, un teléfono por archivo. Vincular de nuevo lo reemplaza. `--state` nombra otro archivo, así que dos teléfonos necesitan dos archivos de estado. `veloq agent --pair` guarda la vinculación del agente en un archivo propio, junto a este. Un vínculo caduca tras {{fact link.idleDays}} días sin conexión, y cada conexión lo renueva.

## Los subcomandos

| Comando | Qué hace |
|---|---|
| `veloq pair` | Vincula este ordenador a un teléfono. |
| `veloq phones` | Lista los teléfonos que anuncian el vínculo en esta red, y el vinculado. `--listen` fija cuántos segundos escuchar. |
| `veloq import PATH...` | Recorre las rutas, envía lo que le falta al teléfono, muestra su vista previa y pregunta. |
| `veloq export --form FORM DIR` | Escribe la biblioteca en una carpeta. |
| `veloq get METHOD [JSON]` | Le pide una lectura al teléfono. Un método que escribe se rechaza. |
| `veloq call METHOD [JSON]` | Llama a cualquier método, de lectura o de escritura. |
| `veloq methods` | Lista cada método, el permiso que necesita y lo que hace. |
| `veloq dash` | El [panel de terminal](../the-terminal-dashboard/). |
| `veloq agent` | Un [servidor para un agente](../giving-an-agent-your-library/), que solo lee. `--pair` vincula antes al agente. |
| `veloq connect` | Sirve la página de Connect desde este ordenador. |
| `veloq relay` | Ejecuta [un relé propio](../../../connect/advanced/running-your-own-relay/). |

`veloq --help` y `veloq SUBCOMMAND --help` listan todas las opciones.

### Opciones que comparten todos los comandos

`--json` imprime un objeto JSON por línea, `--phone ADDR:PORT` da la dirección directa del teléfono (o `VELOQ_LINK_PHONE`) para probar antes que el relé, `--relay` y `--stun` nombran un relé o un servidor STUN propios, `--direct-only` nunca usa el relé, `--state` nombra el archivo de vinculación, y `--wait-limit` fija cuántos segundos esperar a que el teléfono vuelva. Sin `--wait-limit` el comando espera para siempre.

## Importar

`veloq import` toma carpetas, archivos y archivos comprimidos de FIT, GPX y TCX. Le pregunta al teléfono qué archivos ya tiene y envía solo el resto. El teléfono los analiza y muestra una vista previa, que confirmas tú, o la confirma `--yes` por ti. El teléfono tiene que estar abierto y desbloqueado para que las actividades lleguen.

`veloq import --watch --yes DIR` sigue ejecutándose e importa cada archivo que aparece o cambia, sin vista previa, así que necesita `--yes`. Un archivo cuenta cuando su tamaño y su hora se han mantenido iguales durante `--settle` segundos (2 por defecto), y las carpetas se vuelven a listar cada `--rescan` segundos (10 por defecto) para las unidades que no envían avisos de cambio. Cada archivo termina como enviado, retenido, duplicado, ilegible, rechazado o en espera.

## Exportar

`veloq export` escribe `fit`, `gpx`, `table` o `decrypted`, que corresponden a Archivos FIT, Archivos GPX, Tabla de actividades y Archivo abierto de la página de Connect. No tiene forma sellada, que la página y Python sí tienen. `--since` y `--until` toman un día como `YYYY-MM-DD`, leído como la hora de reloj en que se grabó la actividad y sin desplazar por la zona horaria de este ordenador, o segundos en ese mismo reloj, y `--sports` toma familias de deportes entre Ride, Winter, Run, Water, Foot, Strength y Other.

## Salida y códigos de salida

El progreso va a la salida de error estándar y los resultados a la salida estándar. Con `--json`, cada línea es un evento: `scanned`, `sending`, `building`, `reading`, `importing`, `waiting`, `resumed`, `preview`, `declined`, `imported`, `watched` o `exported`. Un evento `waiting` dice por qué: `background`, `dropped`, `silent` o `locked`. `locked` es una escritura mientras el teléfono no está al frente, y abrir Veloq deja que siga.

| Salida | Significa |
|---|---|
| 0 | Hecho, o nada que enviar |
| 1 | Un error, como texto en la salida de error estándar, o como un evento `error` en la salida estándar con `--json` |
| 2 | Se rechazó una importación, o no guardó nada |

Para el teléfono, el vínculo del comando aparece listado como `veloq-link-example`.
