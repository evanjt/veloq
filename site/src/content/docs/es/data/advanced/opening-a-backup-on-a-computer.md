---
title: Abrir una copia de seguridad en un ordenador
description: Leer una copia sellada o una exportación cifrada con la clave de recuperación y sin teléfono, con el comando veloq-unseal.
draft: true
sidebar:
  order: 2
translatedFrom: 53e54d28e1d5098b1f66897a648e3f6cf76411be
claims:
  - says: veloq-unseal takes a backup folder, an encrypted export zip or one sealed file, and a folder to write to.
    proof: modules/veloqrs/rust/veloq-unseal/src/main.rs#USAGE
  - says: The recovery key is read from the VELOQ_RECOVERY_KEY variable, from a key file, or from a prompt, and never from the command line.
    proof: modules/veloqrs/rust/veloq-unseal/src/main.rs#read_key
  - says: It writes one FIT file for each activity, a record.json, an activity.json where there are recorded strength sessions and a wellness.json where the backup holds wellness rows.
    proof: modules/veloqrs/rust/veloq-unseal/src/carrier.rs#Report
  - says: The record has to sit beside the packs, because the recovery key's wrap is kept in it.
    proof: modules/veloqrs/rust/veloq-unseal/src/carrier.rs#NoRecord
  - says: An activity a pack holds only as the engine's own rows has no FIT file and is named at the end.
    proof: modules/veloqrs/rust/veloq-unseal/src/main.rs#rides_without_fit
  - says: The command exits 0 when nothing went wrong, 1 on a problem and 2 when it was used wrongly or no key was given.
    proof: modules/veloqrs/rust/veloq-unseal/src/main.rs#ExitCode
  - says: Each release lists the SHA-256 digest of every file it attaches in SHA256SUMS.
    proof: .github/workflows/release.yml#SHA256SUMS
---

No necesitas Veloq, ni un teléfono, para leer una copia de seguridad sellada. Necesitas los archivos y la clave de recuperación. `veloq-unseal` es un comando pequeño que los abre y escribe tus actividades como archivos FIT, que casi todo el software de entrenamiento lee.

Lee lo que contiene un destino, así que primero pasa los archivos al ordenador: la carpeta **Veloq** de un servidor WebDAV, la carpeta donde escribió Veloq, o una exportación cifrada que hiciste en **{{label backup.sectionExport}}**. Una copia de Google Drive vive en una carpeta oculta que solo Veloq puede abrir, así que para esa haz en cambio una exportación cifrada. [Cómo se sellan las copias de seguridad](../how-backups-are-sealed/) explica qué es cada archivo.

## Comprobar la descarga

Cada versión lista el resumen SHA-256 de cada archivo que adjunta en `SHA256SUMS`. En la carpeta donde descargaste, comprueba los archivos que tienes con:

```text
sha256sum --ignore-missing -c SHA256SUMS
```

Una línea que termina en `OK` coincide con el archivo con el que se compiló la versión. `FAILED` significa que el archivo se cambió o se dañó después de publicar la versión, así que descárgalo de nuevo antes de abrir una copia con él.

## Ejecutarlo

```text
veloq-unseal [--key-file FILE] INPUT OUTPUT_DIR
```

`INPUT` es una carpeta de copia, un zip de exportación cifrada o un archivo sellado suelto, y `OUTPUT_DIR` se crea si no existe. La clave de recuperación se lee de la variable `VELOQ_RECOVERY_KEY`, del archivo que nombra `--key-file`, o de una petición en pantalla. Nunca se toma de la línea de comandos, donde la guardarían la lista de procesos y el historial de la shell. Los espacios, los guiones y las mayúsculas de la clave no importan.

```text
export VELOQ_RECOVERY_KEY='ABCD EFGH IJKL MNOP QRST UVWX YZ'
veloq-unseal ~/Downloads/veloq-export-2026-12-18.sealed.zip ~/veloq-out
```

La clave de arriba es un marcador de posición y no abre nada.

## Qué sale

- Un archivo por cada actividad, tal como lo tiene la copia: el original, con su propia extensión (`.fit`, `.gpx`, `.tcx` o `.health.json`). Una actividad sin original recibe un archivo FIT reconstruido a partir de las filas guardadas. Otro archivo guardado junto a un original sale como `<activity key>-<n>.<extension>`.
- `record.json`: los nombres de tus secciones, ediciones y ajustes, leídos del registro más reciente de la carpeta. Una carpeta guarda todos los registros, así que la herramienta nombra el que leyó y cuántos más antiguos pasó por alto. Un registro bajo otro id de clave de la misma clave de recuperación, como deja una restauración en un teléfono nuevo, se escribe en una carpeta propia con el nombre de ese id de clave.
- `activity.json`, cuando la copia contiene sesiones de fuerza que grabaste.
- `wellness.json`, cuando la copia contiene filas de bienestar.

Una actividad que los paquetes guardan solo como filas propias de Veloq no tiene ni original ni archivo FIT, así que no se escribe nada suyo, y el comando las lista al final. Todo lo rechazado, ausente o contradicho por la lista de meses se imprime como un problema, y el comando termina con 1.

## Cuando se detiene

| Dice | Significa |
|---|---|
| No sealed record was found | La carpeta tiene paquetes pero no el registro. El registro lleva la envoltura de la clave, así que tiene que estar junto a ellos |
| The recovery key does not open the sealed record | La clave es incorrecta, o pertenece a otra biblioteca. Una copia hecha antes de cambiar la clave necesita la antigua |
| Holds no sealed objects | La entrada no contiene archivos sellados |

Los códigos de salida son 0 para una ejecución limpia, 1 para un problema y 2 para un uso erróneo o la falta de clave.
