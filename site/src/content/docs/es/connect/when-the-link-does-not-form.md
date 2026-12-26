---
title: Cuando el enlace no se forma
description: Qué significa cada mensaje de la página y qué hacer al respecto.
sidebar:
  order: 5
translatedFrom: f82f5a47e2284351352743020d27e82c38931bba
claims:
  - says: Writes need Veloq in front on the phone, and a write while it is locked answers that the phone is locked.
    proof: modules/veloqrs/rust/veloqrs/src/remote/service.rs#PHONE_LOCKED
  - says: A wake lets the phone answer reads for a short window while Veloq is not open.
    proof: src/features/settings/lib/deviceLink/remoteLink.ts#WAKE_WINDOW_MS
  - says: There is no relay of data, so if the two devices cannot form a direct path the link does not work.
    proof: modules/veloqrs/rust/veloq-link/src/lib.rs
  - says: A link code lasts two minutes and can be used once.
    proof: modules/veloqrs/rust/veloq-link/src/pairing.rs#PAIRING_TTL_SECS
  - says: A link lapses after thirty days without a connection.
    proof: modules/veloqrs/rust/veloq-link/src/pairing.rs#LINK_TTL_SECS
  - says: A page and a phone that do not speak the same version of the link say which one to update.
    proof: web/connect/link.ts
  - says: Clearing the browser's data makes the page forget its link.
    proof: web/connect/session.ts
---

Casi todo lo que sale mal con Connect es una de tres cosas: el teléfono no está abierto, el código está caducado o los dos dispositivos no se encuentran. Los mensajes de abajo son las palabras que aparecen en la página y en el teléfono.

{{walk connect-read-errors}}

## La página y el teléfono

| Ves | Significa | Qué hacer |
|---|---|---|
| **Abre Veloq en tu teléfono y mantenlo desbloqueado** | El teléfono no responde. | Abre Veloq y déjalo al frente. La página se conecta sola. |
| **Abre Veloq en tu teléfono para cambiar esto** | Las lecturas pueden salir de la copia o de un despertar breve, pero un cambio necesita la app al frente. | Abre Veloq en el teléfono y vuelve a hacerlo. |
| **Necesita tu teléfono** | Esa página no está en la copia de esta computadora. | Abre Veloq en el teléfono. |
| **Código de enlace no válido, o ya caducó**, en el teléfono | El código tiene más de {{fact link.pairingSeconds}} segundos, o ya se usó. | Toma un código nuevo de la página y escanea otra vez. |
| **Actualiza Veloq en tu teléfono** | El teléfono es más antiguo de lo que la página entiende. | Actualiza Veloq y recarga la página. |
| **Recarga esta página** | El teléfono es más nuevo que la página. | Recarga. Si sigue igual, la página nueva aún no está en línea. |
| **Este navegador no puede enlazarse con el teléfono** | El navegador no puede hacer la conexión o guardar su clave. | Usa una versión actual de Chrome, Edge o Firefox. |
| **Este navegador olvidó su enlace** | Se borraron sus datos guardados. | Escanea otra vez. |

{{walk connect-phone-behind}}

## Enlazado, pero la página espera

Para la mayoría de las cosas, un enlace necesita que el teléfono esté abierto. Leer desde la copia funciona sin eso, y un push puede despertar el teléfono unos segundos para traer lo que cambió. Las escrituras, las importaciones y las exportaciones siempre necesitan Veloq abierto y al frente.

En un iPhone, un despertar que no se entrega muestra en su lugar una notificación para tocar.

Después de desconectar en el teléfono, o cuando el teléfono lleva un rato fuera de alcance, la página ofrece **Notificar al teléfono**. Pide al ayudante que muestre una notificación en el teléfono, que tocas para abrir Veloq. La página dice cuándo se envió la petición. El ayudante permite una notificación así al día por enlace, así que una segunda pulsación el mismo día se rechaza y la página lo indica.

## Los dos dispositivos no se encuentran

Veloq no usa ningún servidor para llevar tus datos. Los dispositivos se encuentran a través de un ayudante que los presenta y luego hablan directamente. Si no se forma un camino directo, el enlace no funciona, y no hay un relé de respaldo.

- Pon primero los dos en la misma Wi-Fi. El consejo de la propia página cuando no llega al teléfono es el mismo.
- En **{{label remoteLink.title}}**, **{{label remoteLink.advancedTitle}}**, comprueba que **{{label remoteLink.directTitle}}** esté activado. Lo está por defecto. Ahí el teléfono muestra cada dirección en la que responde, cada una con su propio **{{label remoteLink.directAddressCopy}}**.
- Con una VPN, el teléfono tiene más de una dirección y la computadora solo llega a algunas. Cuando la página dice que el teléfono no respondió, ofrece un cuadro para una dirección: escribe una de las que muestra el teléfono y la página la marca de inmediato. El comando `veloq` acepta la misma dirección con `--phone ADDR:PORT`.
- Una red de trabajo o de invitados que aísla los dispositivos entre sí bloquea el camino directo.
- Llegar a una computadora de casa desde un teléfono con datos móviles no se ha medido, así que Veloq no lo promete.

## Un enlace que se fue

Un enlace caduca tras {{fact link.idleDays}} días sin conexión. Entonces la página necesita un escaneo nuevo. También puedes quitar un navegador en el teléfono, en **{{label remoteLink.title}}**, y la página pedirá enlazarse otra vez.

[Enlazar una computadora](../linking-a-computer/) tiene los pasos.
