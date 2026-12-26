---
title: Borrar tus datos
description: Cerrar sesión, borrar la biblioteca de este teléfono y qué conserva cada opción.
sidebar:
  order: 7
translatedFrom: 931148c869378258849ffba3edf4ef9d771136ad
claims:
  - says: Remove this source takes one source off the library and keeps every activity and figure it brought.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/library/sources.rs#remove_source
  - says: With no other source connected, Sign out keeps the library on the phone and removes the credentials of the source it signed in through.
    proof: src/shared/app/AuthStore.ts#signOut
  - says: With another source connected, Sign out removes the source it signed in through and the library stays open on the others.
    proof: src/shared/app/AuthStore.ts#signOut
  - says: Removing intervals.icu can also end Veloq's access at intervals.icu, and the confirm says so.
    proof: src/shared/app/AuthStore.ts#removeSource
  - says: The confirm for Sign out names the source it removes and the sources that stay.
    proof: src/features/settings/components/LibraryActionsSection.tsx#LibraryActionsSection
  - says: Delete library signs out and deletes the library on the phone, and the confirm lists what comes back, what is deleted and what is kept.
    proof: src/shared/storage/wipeInventory.ts#WIPE_INVENTORY
  - says: Recordings made on the phone are kept by a wipe.
    proof: src/shared/storage/wipeInventory.ts#WIPE_INVENTORY
  - says: The confirm names the backups already saved to a folder, a server, Google Drive or iCloud Drive, which the wipe leaves where they are.
    proof: src/shared/storage/wipeInventory.ts#savedElsewhereText
  - says: Delete library offers to back up first.
    proof: src/features/settings/components/LibraryActionsSection.tsx#backUpFirst
---

Hay tres acciones, y solo la última borra tu biblioteca.

{{gallery library-actions signed-in}}

## {{label sources.remove}}

Quita una fuente de la biblioteca: intervals.icu, una clave de Garmin, archivos importados o el almacén de salud del teléfono. Cada actividad y cada cifra que trajo se queda en la biblioteca y sigue contando en tus secciones, récords y mapa de calor. La confirmación nombra lo que se detiene, como los entrenamientos planificados, las subidas y las alertas mientras Veloq está cerrado. Quitar intervals.icu también puede terminar el acceso de Veloq en intervals.icu, y la confirmación lo dice.

## {{label settings.signOut}}

Cierra tu sesión en la fuente con la que entraste. Si no hay otra fuente conectada, tus actividades, secciones y ajustes se quedan en el teléfono, así que volver a entrar con la misma cuenta es rápido y funciona sin red.

Si hay otra fuente conectada, cerrar sesión quita la fuente con la que entraste, igual que {{label sources.remove}}. La biblioteca sigue abierta con las demás, y la confirmación las nombra.

## {{label settings.deleteLibrary}}

Cierra la sesión y borra la biblioteca de este teléfono. No se puede deshacer. Antes de hacer nada, muestra una lista en cuatro partes:

- lo que vuelve cuando inicias sesión de nuevo, como las actividades de intervals.icu y las secciones encontradas en ellas;
- lo que se borra para siempre, como tus cambios en actividades, etiquetas, umbrales y zonas, nombres y ediciones de secciones, la configuración de copias de seguridad, la clave de recuperación de las copias, los sensores emparejados, las sesiones de fuerza y los navegadores enlazados;
- lo que se queda en el teléfono, que son las actividades que grabaste en él;
- las copias de seguridad ya guardadas en una carpeta, un servidor, Google Drive o iCloud Drive, que el borrado deja donde están. La lista las nombra solo cuando hay una copia en alguno de esos lugares.

Lee la parte del medio. Es la que importa. Si quieres una copia antes, la confirmación ofrece primero una copia de seguridad y luego te pregunta otra vez. Si ya hay una copia en una carpeta, un servidor, Google Drive o iCloud Drive, y no has vuelto a escribir tu clave de recuperación para comprobarla, la confirmación ofrece primero **{{label alerts.disconnectAndClearShowKey}}**. Guarda la clave antes de borrar, porque el teléfono la olvida y una copia guardada en otro sitio solo se abre con una copia de la clave que hayas guardado. Para ver qué contiene una copia y adónde va, mira **{{label backup.title}}**.

{{walk settings-backup}}

## Lo que esto no alcanza

Una copia de seguridad que ya pusiste en una carpeta, un servidor, Google Drive o iCloud Drive se queda donde la pusiste. Cerrar sesión en Google Drive deja las copias ahí, y Veloq sigue apareciendo en las conexiones de tu cuenta de Google hasta que lo quites allí. Lo que borra las copias es quitarlo, o borrar los datos ocultos de la app en los ajustes de Drive. Bórralas donde están.

Los datos que guardamos son pocos: el proxy de inicio de sesión y el token de notificaciones push de tu dispositivo. [Borra tus datos de Veloq](/delete-data/) explica cómo pedir que se eliminen.
