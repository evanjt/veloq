---
title: Qué funciona sin intervals.icu
description: Qué puede hacer cada forma de iniciar sesión, y qué necesita una cuenta de intervals.icu.
sidebar:
  order: 3
translatedFrom: 062380e143bee7311faf881a1c2b60d69dbbc629
claims:
  - says: Each way of signing in is one of intervals.icu with OAuth, intervals.icu with an API key, a Garmin key, imported files alone, or the demo.
    proof: src/shared/app/source/index.ts#SOURCES
  - says: Only the intervals.icu sign-ins have pages of their own to send you to.
    proof: src/shared/app/source/index.ts#links
  - says: A push token is registered only with an OAuth sign-in, since the server proves the athlete with an OAuth token alone.
    proof: src/shared/app/source/index.ts#remotePush
  - says: The phone announces an activity that arrives without your action where a source delivers activities in the background, which is an intervals.icu push or a Garmin pull.
    proof: src/shared/app/source/index.ts#localNotify
  - says: An OAuth grant carries scopes, so writing needs a write scope it may lack.
    proof: src/shared/app/source/index.ts#scoped
  - says: A new recording stays on the device when no credential that can upload is held, when the grant has no write permission, or when you turned automatic upload off.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/recording_destination.rs#FfiKeptReason
  - says: Soreness, fatigue, stress, mood and motivation come from intervals.icu alone, and fitness, fatigue, form and eFTP come from intervals.icu alone, blank without it.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/wellness_resolve.rs#PRECEDENCE
  - says: A library of imported files has no account, no credential and no connector.
    proof: src/shared/app/source/index.ts#files
---

No necesitas una cuenta de intervals.icu para usar Veloq. La biblioteca está en el teléfono, y una clave de Garmin, archivos de actividad, actividades que grabas y el almacén de salud del propio teléfono pueden llenarla. Lo que cambia sin cuenta es lo que la cuenta hacía por ti.

## Qué puede hacer cada forma de entrar

| | Abre sus propias páginas | Notificaciones push | Actividades anunciadas al llegar | Escribir necesita un permiso |
|---|---|---|---|---|
| {{label settings.authOAuth}} | {{fact sources.oauth.sitePages}} | {{fact sources.oauth.remotePush}} | {{fact sources.oauth.localNotify}} | {{fact sources.oauth.scoped}} |
| {{label settings.authApiKey}} | {{fact sources.apiKey.sitePages}} | {{fact sources.apiKey.remotePush}} | {{fact sources.apiKey.localNotify}} | {{fact sources.apiKey.scoped}} |
| {{label settings.authGarmin}} | {{fact sources.garmin.sitePages}} | {{fact sources.garmin.remotePush}} | {{fact sources.garmin.localNotify}} | {{fact sources.garmin.scoped}} |
| {{label filesSource.authLabel}} | {{fact sources.files.sitePages}} | {{fact sources.files.remotePush}} | {{fact sources.files.localNotify}} | {{fact sources.files.scoped}} |
| {{label settings.authDemo}} | {{fact sources.demo.sitePages}} | {{fact sources.demo.remotePush}} | {{fact sources.demo.localNotify}} | {{fact sources.demo.scoped}} |

La tabla se lee del código cuando se compila este sitio.

Cada fuente que tienes es una fila en la página de la cuenta. Una clave de Garmin sola se ve así, con las demás formas de entrar por añadir:

{{gallery sources-list added-source}}

## Garmin e intervals.icu juntos

Se pueden conectar los dos a la vez, desde la primera pantalla con **{{label login.startBoth}}** o más tarde desde el conector de Garmin. La clave de Garmin se añade junto al inicio de sesión de intervals.icu y nunca lo reemplaza. De qué fuente se prueba cada tipo de cifra, y en qué orden, está en [qué cifra gana](../which-figure-wins/).

Con las dos conectadas, el push de intervals.icu es la alerta, y la descarga de Garmin rellena las actividades que todavía no han llegado. La primera pantalla lista lo que trae cada inicio.

## Qué significa

- **Páginas.** Solo los dos inicios de sesión de intervals.icu tienen un sitio propio al que mandarte. Una clave de Garmin, los archivos y la demostración no tienen ninguno.
- **Push.** Las notificaciones push necesitan un inicio de sesión OAuth, porque el servidor demuestra quién eres solo con un token OAuth. Una clave de API no puede registrar una.
- **Actividades anunciadas.** Donde una fuente entrega actividades en segundo plano, el propio teléfono anuncia una nueva. Eso es un push de intervals.icu, que tiene un inicio de sesión OAuth y no una clave de API, o una descarga de Garmin. No necesita ningún token.
- **Escribir.** Un inicio de sesión OAuth lleva permisos, así que enviar una actividad necesita un permiso de escritura que quizá no concediste.

## Grabar sin una cuenta

Una actividad que grabas se guarda en el teléfono con el inicio de sesión que tengas. Solo va a intervals.icu cuando hay una credencial que puede subir, el permiso deja escribir y la subida automática está activada. Si no, se queda en el dispositivo. Cómo se reintentan las subidas está en [cómo funciona la sincronización](../how-sync-works/).

## Cifras

Sin intervals.icu, la carga, el fitness, la fatiga, la forma, el ritmo de subida y el eFTP quedan en blanco. Mira [qué cifra gana](../which-figure-wins/). Los cinco valores autoinformados (dolor muscular, fatiga, estrés, ánimo y motivación) no tienen otra fuente, así que un día no muestra ninguno. [De quién es el número](../../../fitness/whose-number-it-is/) lista lo que una biblioteca sin intervals.icu sigue mostrando.

## Qué sigue igual

Las rutas y las secciones, el mapa y los gráficos se calculan en el teléfono a partir de las actividades de la biblioteca, así que no dependen de dónde vinieron las actividades.
