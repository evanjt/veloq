---
title: Vincular un ordenador
description: Escanea un código y un navegador puede leer tu biblioteca. Qué tocar en cada lado, qué se te pregunta y cómo deshacerlo.
sidebar:
  order: 2
translatedFrom: 295030c1752493f652d1075a93468799bcc89471
claims:
  - says: A removed computer's name and its changes stay for ninety days unless cleared, and its deletes, imports and exports stay for ninety days.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/link/devices.rs#REMOVED_KEEP_DAYS
  - says: Connect is not behind an experimental switch, and Linked devices is always in Settings.
    proof: src/features/settings/screens/SettingsTabScreen.tsx
  - says: A link code lasts two minutes and can be used once.
    proof: modules/veloqrs/rust/veloq-link/src/pairing.rs#PAIRING_TTL_SECS
  - says: A link lapses after thirty days without a connection, and each connection renews it.
    proof: modules/veloqrs/rust/veloq-link/src/pairing.rs#LINK_TTL_SECS
  - says: The phone asks what the browser may do before anything is shared, reading is always given, and deleting starts off.
    proof: src/features/settings/components/PairingAskSheet.tsx
  - says: The page keeps a copy of the library in the browser unless the athlete turns that off, and anyone who can use that browser can read it.
    proof: web/connect/session.ts#KEEP_COPY
  - says: A browser that is unlinked from the page can also be removed from the phone, and the phone can remove it on its own.
    proof: web/connect/shell/AccountMenu.tsx
  - says: The page says to use a current Chrome, Edge or Firefox where it cannot link.
    proof: src/i18n/locales/en-GB.json#unsupported
  - says: A day after a computer is linked, the phone posts one notification that names it and when it was linked, and removing the computer cancels that notification.
    proof: src/features/settings/lib/notifications/notificationService.ts#scheduleLinkNotice
---

Connect pone tu biblioteca en un navegador de un ordenador, mientras la biblioteca en sí sigue en tu móvil. Vincular es el único paso que hay que hacer antes. Lleva un minuto y no hay que crear ninguna cuenta.

## En el ordenador

Abre **veloq.fit/connect** en una versión actual de Chrome, Edge o Firefox. La página muestra un código QR y tres pasos.

{{walk connect-link}}

## En el móvil

Abre **{{label settings.groupKeeps}}** en Ajustes, luego **{{label remoteLink.title}}**.

{{walk settings-linked-devices}}

Toca **{{label remoteLink.link}}**. La cámara se abre como **{{label remoteLink.scanTitle}}**. Apúntala al código del ordenador. El móvil acepta un código durante {{fact link.pairingSeconds}} segundos y una sola vez. La página dibuja uno nuevo mientras espera, y un código ya usado o caducado se rechaza.

## Qué se te pregunta

Antes de compartir nada, el móvil pregunta qué puede hacer el navegador. Leer tu biblioteca se concede siempre. Los demás son interruptores, mostrados para los permisos que pidió el navegador, y la página los pide todos. Editar e importar empiezan activados, y borrar empieza desactivado:

- **{{label remoteLink.allowEdit}}** le permite renombrar y cambiar ajustes y secciones.
- **{{label remoteLink.allowImport}}** le permite traer archivos de actividad.
- **{{label remoteLink.allowDelete}}** le permite quitar secciones, entrenamientos de fuerza y etiquetas. Ningún permiso borra una actividad.

Toca **{{label remoteLink.confirm}}** para vincular, o **{{label remoteLink.decline}}** para parar. El navegador se identifica por su marca y su sistema, como Chrome en Windows. Después puedes renombrarlo.

Una vez hecha la vinculación, el móvil puede preguntarte si Veloq puede enviar notificaciones. Así es como un navegador vinculado le pregunta al móvil qué ha cambiado cuando Veloq no está abierto.

Un día después de vincular un ordenador, el móvil publica una notificación que lo nombra y dice el día en que se vinculó. Al tocarla se abre la página de ese ordenador, donde está {{label remoteLink.remove}}. Quitar el ordenador cancela la notificación.

## Qué puede ver

Un navegador vinculado puede leer todo lo de tu biblioteca que sus permisos permitan, y el móvil muestra quién está leyendo mientras ocurre. No hay copia en ningún servidor de Veloq. Por defecto, la página guarda una copia en el navegador para que siga abriéndose cuando el móvil no está cerca, y el menú de la cuenta tiene un interruptor para no guardar ninguna. La copia está cifrada con una clave guardada en el mismo almacenamiento del navegador, así que es tan privada como la cuenta y el disco de ese ordenador: quien pueda usar ese navegador puede leerla. En un ordenador compartido, vincula solo por una sesión o desactiva la copia. El detalle de lo que cruza el enlace está en [qué envía el enlace](../advanced/what-the-link-sends/).

## Cuánto dura

Un enlace caduca tras {{fact link.idleDays}} días sin conexión, y cada conexión lo renueva. Un ordenador que usas cada semana sigue vinculado. Uno que dejas una temporada pide un escaneo nuevo.

## Quitar un enlace

Cualquiera de los dos lados puede terminarlo.

- En el ordenador, abre el menú de la cuenta y elige **{{label connectPage.unlink}}**. Mientras el móvil está conectado, un cuadro ofrece quitarlo también del móvil. Si no, el móvil descarta el navegador cuando el enlace caduca, o lo quitas tú allí. La página borra sus claves y su copia en cualquier caso.
- En el móvil, abre **{{label remoteLink.title}}**, elige el dispositivo y **{{label remoteLink.remove}}**. La página borra su copia la próxima vez que llega al móvil, o cuando el enlace caduca.

Ninguno de los dos borra nada de tu móvil.

Un ordenador quitado pasa a **{{label remoteLink.removedTitle}}**, al final de la lista, con lo que cambió. Su nombre se queda hasta {{fact link.removedKeepDays}} días, salvo que toques **{{label remoteLink.removedClear}}**. Los borrados, importaciones y exportaciones que hizo también se quedan {{fact link.removedKeepDays}} días.

## Si no se vincula

Mira [cuando el enlace no se forma](../when-the-link-does-not-form/).
