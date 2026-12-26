---
title: Ejecutar tu propio relé
description: Cómo presentar tu teléfono y un ordenador mediante un relé que ejecutas tú, qué cambia con eso y qué se queda con el de Veloq.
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

El relé de Veloq en `{{fact hosts.relay}}` es un ayudante que presenta tu teléfono y un ordenador entre sí. Ve los mensajes de preparación y las direcciones de ambos extremos mientras se encuentran, y luego se aparta, y tu biblioteca nunca pasa por él. Si prefieres no usarlo ni para eso, puedes ejecutar el tuyo.

## Qué hace un relé

Pasa mensajes de preparación entre dos dispositivos, y nada más. Un relé no lleva datos de la biblioteca. Si los dos dispositivos no encuentran un camino directo una vez presentados, el vínculo falla.

## Ejecutar uno

En un ordenador al que lleguen los dos dispositivos, ejecuta:

```
veloq relay
```

Imprime la dirección que hay que dar al teléfono, terminada en una barra. `--listen` elige la dirección y el puerto donde escuchar, y sin él el relé toma todas las direcciones de red del ordenador en el puerto 8787.

Para llegar al relé por TLS sin un segundo programa, dale una cadena de certificados y su clave, ambos archivos PEM:

```
veloq relay --cert chain.pem --key key.pem
```

Entonces sirve `wss` en el mismo puerto, y le da al teléfono una dirección `wss://` que rellenar con un nombre para el que sea el certificado. Dar uno de los dos sin el otro se rechaza. El relé no renueva ni obtiene certificados, así que reinícialo después de reemplazar los archivos.

En el teléfono, abre **{{label remoteLink.title}}**, luego **{{label remoteLink.advancedTitle}}**, y escribe la dirección en **{{label remoteLink.relayLabel}}**. El teléfono la comprueba y dice **{{label remoteLink.relayAnswered}}** o **{{label remoteLink.relayNoAnswer}}** Un campo en blanco vuelve al relé de Veloq. **{{label remoteLink.stunLabel}}** funciona igual para el servidor STUN, como `host:port`.

{{walk settings-linked-devices}}

Una invitación lleva consigo el relé que eligió el teléfono, así que los dos extremos se encuentran en el mismo sitio. Un ordenador que nombra un relé para sí, con `veloq pair --relay`, se lo dice al teléfono de la misma manera.

## Servir la página tú mismo

La página de Connect es un conjunto de archivos estáticos, y también puedes servirlos tú.

`veloq connect` sirve la página desde tu ordenador y la abre en un navegador. La página es la que traía compilada el comando. El puerto se queda en {{fact connect.port}} salvo que des otro, porque un navegador guarda su vinculación para cada dirección y un puerto que cambiara empezaría sin vincular cada vez. Una página servida desde tu propia dirección es un vínculo aparte, distinto del que hiciste en `veloq.fit/connect`. Si no quieres cargar una página web de un servidor en cada visita, esta copia es la opción: solo cambia cuando instalas una versión nueva del comando.

Cada versión también adjunta la página como zip, para que puedas alojarla en un servidor tuyo. El flujo de publicación certifica cada archivo que adjunta, así que `gh attestation verify <file> --repo <owner>/<repo>` comprueba una descarga contra esa certificación. Una copia compilada con `cargo install` desde el registro de crates no está certificada.

## Lo que se queda con el servidor auxiliar de Veloq

Dos cosas no pasan a tu relé.

- **Despertares.** Un relé propio presenta dispositivos, y no tiene ruta para un despertar. El teléfono registra su despertar solo en el servidor auxiliar de Veloq, que responde a las peticiones de despertar solo de los orígenes que lista. El servidor auxiliar de Veloq responde a despertares para su propia página y para `veloq connect` en su puerto por defecto, en `127.0.0.1` o `localhost`. Una página en cualquier otro origen, incluida esa copia en un puerto que elegiste, no puede despertar un Veloq cerrado, y solo lee mientras la app está abierta en el teléfono. [Qué envía el vínculo](../what-the-link-sends/) explica cómo funcionan los despertares.
- **Una página por https.** Una página cargada por una dirección segura solo puede abrir sockets seguros, así que dale a esa página un relé en una dirección `wss`, ejecutando `veloq relay` con `--cert` y `--key`, o con un proxy TLS delante.

Un relé que ejecutas tú es tan privado como la máquina donde corre, y puede leer los mensajes de preparación, que nombran las direcciones de ambos extremos. No puede leer la biblioteca, porque el canal está cifrado entre los dos dispositivos.
