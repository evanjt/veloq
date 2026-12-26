---
title: Qué envía el vínculo
description: Qué cruza entre tu teléfono y un ordenador, qué puede ver cada ayudante del camino y qué puede hacer un dispositivo vinculado.
sidebar:
  order: 3
translatedFrom: 7e0fb78b2964c69974f6a7bcf57173cd8b5d26b0
claims:
  - says: Pairing proofs are an HMAC-SHA256 under the invitation's secret over the role and both certificate fingerprints, and each end then holds the other's fingerprint.
    proof: modules/veloqrs/rust/veloq-link/src/pairing.rs#proof
  - says: The relay's rooms hold two peers, take only offer, answer, ice and bye messages, and cap a message and the number a peer may send.
    proof: oauth-proxy/src/link/room.ts#SETUP_TYPES
  - says: A third peer joining a room pushes out the oldest.
    proof: oauth-proxy/src/link/room.ts#MAX_PEERS
  - says: A wake is a push the phone can answer for a few seconds, and the worker allows two quiet wakes a minute, six an hour and one visible wake a day for each link.
    proof: oauth-proxy/src/link/wake.ts#WAKE_LIMITS
  - says: A push waits at most a minute for the phone.
    proof: oauth-proxy/src/link/wake.ts#PUSH_TTL_SECS
  - says: The visible wake on an iPhone carries a fixed text and no device name or data.
    proof: oauth-proxy/src/link/wake.ts
  - says: The page's content security policy lets it talk to itself, the helper server and the map and elevation tile hosts.
    proof: web/connect/index.html
  - says: The country shown beside a connection is looked up on the phone from a table inside the app, so nothing is sent to an outside lookup, and it is approximate.
    proof: modules/veloqrs/rust/veloqrs/src/remote/country.rs
  - says: A connection holds sixteen asks outstanding and answers busy to more.
    proof: modules/veloqrs/rust/veloq-link/src/request.rs#MAX_OUTSTANDING
  - says: Reading is always given, and the right to edit, to import and to delete are each a switch on the phone, with deleting starting off.
    proof: src/features/settings/components/PairingAskSheet.tsx
  - says: No method deletes an activity.
    proof: web/connect/methods.json
  - says: The phone writes only when Veloq is in front of the athlete, and a write while the phone is locked answers that the phone is locked.
    proof: modules/veloqrs/rust/veloqrs/src/remote/service.rs
---

Connect no tiene ningún servidor que guarde tu biblioteca. La página, el comando `veloq` y el paquete de Python hablan cada uno con tu teléfono por un único canal cifrado entre los dos dispositivos. Esta página lista qué más interviene y qué puede ver cada parte.

{{diagram linking-a-computer}}

## Preparar el vínculo

El ordenador muestra una invitación, un código QR que dura {{fact link.pairingSeconds}} segundos. Tu teléfono lo escanea, y te pregunta qué puede hacer el dispositivo antes de compartir nada.

Entonces los dos lados demuestran que tienen el secreto de la invitación. Cada prueba es un HMAC-SHA256 con ese secreto sobre el rol de quien envía y las huellas de los dos certificados, así que una prueba hecha para un lado nunca pasa por la del otro. Cada extremo guarda después la huella del otro y rechaza un certificado que no coincida, así que un extraño en el relé no puede ocupar el lugar de ninguno. Un código escrito es más débil que un código QR, cuyo secreto son 32 bytes aleatorios que el relé nunca ve: el código tiene 60 bits, y al relé se le dice la sala que nombra, así que cada intento se encarece estirando el código con Argon2id antes de sacar de él la sala y el secreto. Un relé que averigüe un código todavía puede ocupar el lugar de cualquiera de los extremos en esa vinculación.

El secreto se gasta en su primer uso, con una prueba buena o mala. Un vínculo dura entonces {{fact link.idleDays}} días tras su última conexión, y cada conexión lo renueva.

## Quién ve qué

| Ayudante | Qué ve | Qué nunca ve |
|---|---|---|
| La sala del relé, en `{{fact hosts.relay}}` | La oferta, la respuesta, los candidatos de conexión y una despedida, y las direcciones de ambos extremos mientras la sala está abierta | Ningún dato de la biblioteca. El canal está cifrado entre los dos dispositivos |
| El registro de despertar | La clave de despertar, el token de notificaciones del teléfono, su plataforma, una caducidad y las horas de los despertares recientes | Nombres, actividades, quién eres |
| El servicio de notificaciones | Que se envió un despertar, y en un iPhone el texto fijo "A linked browser is asking to connect" | El nombre de un dispositivo o cualquier dato |
| El servidor STUN, `{{fact hosts.stun}}` | Una consulta de dirección | Nada más |
| `veloq.fit` | Que se descargó una página estática. También suministra el código de la página en cada visita | Nada de lo enviado por el vínculo, salvo que se tome el control del servidor: él escribe el código que lee la biblioteca |

La página en `veloq.fit/connect` se compila desde una versión y se comprueba a diario. Cada despliegue escribe una lista firmada con el SHA-256 de cada archivo, y una tarea diaria vuelve a leer la página en vivo y falla ante cualquier diferencia. Eso detecta una página cambiada. No la impide, y no detecta una página servida solo a un navegador. Para no confiar en absoluto en el servidor, ejecuta `veloq connect`, que sirve la página desde tu propio ordenador.

La sala admite dos pares, y un tercero que entra expulsa al más antiguo. Acepta cuatro tipos de mensaje, limita el tamaño de un mensaje y el número que puede enviar cada par, y se cierra a los diez minutos, así que no puede servir de tubería para nada más.

La política de seguridad de contenido de la página le deja llegar a sí misma, al servidor auxiliar y a los servidores de teselas de mapa y de elevación, y a nada más.

Un teléfono y un ordenador en una misma red pueden conectarse sin el relé, y entonces la conexión dice **{{label connectPage.connection.pathDirect}}**. A través de internet dice **{{label connectPage.connection.pathInternet}}**. Una conexión que presentó el relé dice que la estableció **{{label connectPage.connection.setUpRelay}}**, sea cual sea el camino por el que corra después. El relé solo pasa la preparación: **{{label remoteLink.howRelay}}** No hay relé de datos, así que si los dos dispositivos no pueden formar un camino directo, el vínculo no funciona.

## Despertar el teléfono

Un navegador vinculado guarda su propia copia y puede pedirle al teléfono que envíe lo que cambió aunque Veloq no esté abierto. Eso es una notificación push, y el worker guarda la clave de despertar y el token de notificaciones del teléfono mientras dure el vínculo. Limita un vínculo a dos despertares silenciosos por minuto y seis por hora, y un despertar visible, una notificación que tocas, al día. Un push espera como máximo un minuto al teléfono.

El teléfono responde durante unos segundos, y solo lee. Las escrituras necesitan Veloq al frente, porque un cambio por el vínculo debería ser uno que puedas ver. Una escritura con el teléfono bloqueado se rechaza, y la página dice que abras Veloq en tu teléfono. Mientras un ordenador está conectado, la pantalla del teléfono se queda encendida.

## Qué puede hacer un dispositivo vinculado

Cada vínculo tiene cuatro permisos, que se fijan en el teléfono al crearlo y se cambian después en **{{label remoteLink.title}}**. La lectura siempre se concede. Editar, importar y borrar son interruptores, y borrar empieza desactivado.

| Permiso | Le deja |
|---|---|
| Leer | Leer la biblioteca y exportarla, y terminar su propio vínculo |
| Editar | Renombrar, excluir y cambiar ajustes y secciones |
| Importar | Traer archivos de actividad |
| Borrar | Quitar secciones, etiquetas y entrenamientos de fuerza |

Ningún método borra una actividad, sean cuales sean los permisos. El conjunto de métodos es el de {{fact link.methodCount}} que lista [la referencia de la API del vínculo](/api/), en el protocolo {{fact link.protocol}}.

Una conexión admite dieciséis peticiones a la vez y responde **busy** a más, y cada lista se lee de a una página.

El país junto a cada conexión en el teléfono se busca en una tabla dentro de la app, así que no se consulta ningún servicio externo, y es aproximado: registra dónde se asignó por primera vez un bloque de direcciones.
