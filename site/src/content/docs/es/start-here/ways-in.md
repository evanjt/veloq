---
title: Formas de entrar
description: Todas las formas de traer tus actividades a Veloq y lo que te da cada una.
sidebar:
  order: 2
translatedFrom: fb7bf0d474c955f6b7dcf59472edf68f25cf8281
claims:
  - says: The first screen offers the demo, recording on the phone, intervals.icu, a Garmin key, starting without an account and, on a phone with one, the health store, and under "Other ways in" a restore, connecting both, importing from a computer, signing up and an API key.
    proof: src/features/auth/screens/LoginScreen.tsx
  - says: Setting up both signs in with intervals.icu first and then opens a sheet for the Garmin key, which can be skipped, and the key is added beside the intervals.icu sign-in.
    proof: src/features/auth/components/GarminSetupHost.tsx
  - says: Starting without an account opens a library filled from files, and wipes nothing already on the phone.
    proof: src/shared/app/AuthStore.ts#enterFilesMode
  - says: An API key is checked with intervals.icu before it is kept.
    proof: src/features/auth/hooks/useApiKeyLogin.ts
  - says: Signing in with intervals.icu asks for read access to activities, wellness, the calendar and settings, and asks for write access to activities when the first recording wants to upload.
    proof: src/features/auth/constants.ts
  - says: Signing in to an account over a library with the same identity adopts it, and signing out keeps the library on the phone.
    proof: src/features/auth/lib/accountChange.ts
  - says: Import takes FIT, GPX and TCX files, each also gzipped, and skips files already in the library.
    proof: modules/veloqrs/rust/veloq-import/src/walk.rs
  - says: Inside a folder or an archive, import opens zip, 7z and tar archives and gzip, bzip2, xz and Zstandard files, nested in each other, and knows each by its first bytes when its name is wrong.
    proof: modules/veloqrs/rust/veloq-import/src/walk.rs#READABLE
  - says: One pick takes files and archives together, and the picker, a file shared or opened into the app, and Connect all offer what the import reads from the same table.
    proof: src/shared/native/readable.ts
---

La primera pantalla empieza con **{{label login.tryDemo}}**, una biblioteca de muestra que no guarda nada, y luego ofrece varias puertas. Todas llevan al mismo sitio, una biblioteca en tu teléfono, y se diferencian en lo que la mantiene al día. Más adelante puedes añadir otras fuentes, así que esta primera elección no te compromete a nada.

## Los comienzos

**{{label login.startRecord}}** abre una biblioteca vacía en la pantalla de grabación. No necesita cuenta y guarda cada grabación en el teléfono.

**{{label login.loginWithIntervals}}** es el más completo. Las actividades nuevas llegan solas, junto con tus cifras de bienestar, el calendario planificado y los números propios de intervals.icu. Veloq pide acceso de lectura a tus actividades, tu bienestar, tu calendario y tus ajustes, y solo vuelve a pedir acceso de escritura cuando tu primera grabación quiere subirse. El intercambio del código pasa por `auth.veloq.fit`, un pequeño relé que guarda el secreto de la app y ninguno de tus datos. Necesita red. ¿Aún no tienes cuenta? **{{label login.createAccount}}** abre la página de registro de intervals.icu.

**{{label login.startWithoutAccount}}** es el que no pide registrarse en ningún sitio. Abre una biblioteca vacía y te lleva a la importación de archivos, para que traigas lo que ya tienes. Desde ahí todo funciona en tu teléfono: secciones, rutas, forma física, copias de seguridad y grabación. Lo que dejas es la llegada automática de actividades nuevas, porque nada alimenta la biblioteca.

**{{label login.startGarmin}}** abre una hoja que te lleva a la página de claves de Garmin y luego recibe la clave que pegues. No necesita una cuenta de intervals.icu: Garmin envía tus actividades y tu bienestar, y Veloq busca las nuevas al abrir la app.

Bajo cada botón, la pantalla lista lo que aporta ese comienzo y cuándo te avisa, para que elijas con las ventajas y desventajas delante. Veloq no tiene cuenta propia: puedes añadir o quitar cualquier fuente más tarde y tu biblioteca se queda.

El comienzo con el almacén de salud aparece en un teléfono que lo tenga. Abre la biblioteca y luego pide acceso a ese almacén.

## Garmin e intervals.icu juntos

**{{label login.startBoth}}** inicia sesión en intervals.icu y luego abre la hoja de la clave de Garmin. La clave se añade junto al inicio de sesión de intervals.icu y nunca lo reemplaza, así que las alertas push y el calendario de intervals.icu siguen activos. **{{label login.garminSheetSkip}}** deja Garmin para después, y el conector de Garmin en Fuentes lo añade cuando quieras.

| Datos | intervals.icu | Clave de Garmin | Ambos |
| --- | --- | --- | --- |
| Actividades | {{label login.compareKindActivities}} | {{label login.compareKindActivities}} | {{label login.compareKindActivities}} |
| Bienestar | {{label login.compareKindWellness}} | {{label login.compareKindWellness}} | {{label login.compareKindWellness}} |
| Calendario | {{label login.compareKindCalendar}} | ninguno | {{label login.compareKindCalendar}} |
| Alertas | {{label login.compareNotifyPush}} | {{label login.compareNotifyOnOpen}} | {{label login.compareNotifyPush}} |

## Traer archivos

Empezar sin cuenta te deja en **{{label importCollection.title}}**, a la que también llegas desde Ajustes, en **{{label settings.groupKeeps}}**.

{{walk settings-import}}

Acepta archivos FIT, GPX y TCX, cada uno también en gzip, y archivos comprimidos con ellos, todo en una sola selección, o una carpeta entera. Dentro de una carpeta o de un archivo comprimido abre archivos zip, 7z y tar, y archivos gzip, bzip2, xz y Zstandard, incluso unos dentro de otros, y se guía por lo que contiene un archivo cuando su nombre se equivoca. Los archivos que ya están en la biblioteca se omiten. Veloq también lee exportaciones completas de cuenta. Un archivo compartido con Veloq o abierto en él desde otra app sigue el mismo camino, sea cual sea el archivo comprimido que lo traiga.

## Desde una computadora

**{{label login.importFromComputer}}**, bajo **{{label login.otherWays}}**, también empieza sin cuenta, pero abre **{{label remoteLink.title}}**: una forma de enlazar el navegador de una computadora con el teléfono y mandar actividades de uno a otro. La página que lo explica está en [Connect](../../connect/).

{{walk settings-linked-devices}}

## Otras formas de iniciar sesión

Bajo **{{label login.otherWays}}** están la restauración y la clave, junto a **{{label login.startBoth}}**, la importación desde el ordenador y **{{label login.createAccount}}**:

{{walk sign-in-other-ways}}

- **{{label backup.restoreFromBackup}}** recupera una biblioteca desde una copia de seguridad de Veloq. Mira [copia de seguridad y privacidad](../../data/).
- **{{label login.useApiKey}}** inicia sesión en intervals.icu con una clave que copias de sus ajustes de desarrollador. Veloq la comprueba con intervals.icu antes de guardarla. Es la salida cuando OAuth no funciona, con un coste: no hay notificaciones push.

Un teléfono sin almacén de salud no tiene inicio con almacén de salud. Añade Health Connect o Apple Health después desde **{{label settings.account}}**.

## ¿Ya tienes una biblioteca?

Al cerrar sesión, tu biblioteca se queda en el teléfono, y si vuelves a entrar con la misma cuenta la recupera donde estaba.
