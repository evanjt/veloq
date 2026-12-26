---
title: Archivos que Veloq lee y escribe
description: La estructura de una exportación de biblioteca, cómo distingue Veloq un archivo de otro, qué contiene una exportación GPX o FIT y qué archivos de copia de seguridad acepta una restauración.
sidebar:
  order: 2
translatedFrom: ba6856ba2214bb69ed896aba5467a3c789cb74c9
claims:
  - says: A library export comes in two forms, open files that any unzip tool reads and sealed objects that need the recovery key.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/library/export.rs#LibraryExportForm
  - says: An archive is told apart by its listing and never by its name, with library.json meaning decrypted and a .sealed entry meaning encrypted.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/archive_import.rs#ArchiveForm
  - says: An activity is stored under the key it was packed with, so importing an archive again stores nothing.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/seal/ride_bytes.rs#store_packed_ride
  - says: A decrypted export lists its entries as library.json, record.json, tables, and a folder for each activity with streams.bin, a rebuilt FIT file and the kept originals.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/library/export.rs#SEALED_RECORD_ENTRY
  - says: The identity and device tables are left out of an export, so the link's private key is never in the file.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/library/export.rs#LIBRARY_EXPORT_FORMAT
  - says: A single GPX file is GPX 1.1 with latitude and longitude to six places, and the start time only in the metadata.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/export.rs#generate_gpx
  - says: A single FIT file is the original with only the messages that describe the activity, and the serial number and sensor numbers blanked, unless the home trim cut the track, and then it is rebuilt from what is stored.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/export.rs#kept_fit_original_with_source
  - says: The export sheet's FIT line says whether the file is the kept original or one rebuilt from stored rows, and a kept original holds no edits made in Veloq.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/export.rs#fit_source_of
  - says: A FIT course made from a route or a section holds a Start and a Finish point.
    proof: modules/veloqrs/rust/veloqrs/src/fit/course.rs
  - says: The bulk forms the engine can write are encrypted, decrypted, a zip of GPX files, a zip of FIT files and one table of activities.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/library/export.rs#LibraryExportForm
  - says: The app restores .sealed, .zip, .veloq and .veloqdb files, told apart by their first bytes.
    proof: src/features/settings/lib/backup/backupFileKind.ts#SIGNATURES
---

Esta página es una referencia. Lista lo que contiene cada archivo que genera Veloq, para que tú o un script puedan abrir uno sin la app. Cómo se cifran los archivos sellados está en [Cómo se sellan las copias de seguridad](../how-backups-are-sealed/).

## Una exportación de la biblioteca

La haces en **{{label backup.title}}**, en **{{label backup.sectionExport}}**, con **{{label backup.exportBackup}}**. Pide una de dos formas:

- **{{label backup.exportEncrypted}}**, la forma para guardar: los mismos objetos sellados que contiene un destino de copia de seguridad, en un solo zip. Se abre en Veloq en otro teléfono, o con la clave de recuperación en un ordenador.
- **{{label backup.exportDecrypted}}**: archivos abiertos. Quien tenga el zip puede leer tu entrenamiento.

Las actividades no se recortan con el ajuste de casa en ninguna de las dos formas, y el `library.json` de una exportación descifrada lo dice cuando el ajuste está activado. Se lista cada actividad que contiene la biblioteca, incluidas las que vinieron de Health Connect o Apple Health, salvo que la exportación se haya acotado por fecha o por deporte.

### Descifrada

```text
library.json                       the index: format, schema version, options and the activities
record.json                        names, sections and settings, as a record backup writes them
tables/<name>.jsonl                a table of the whole library, one JSON row a line
tables/<name>.bin                  the binary columns of that table
rides/<key>/streams.bin            the activity's stored streams
rides/<key>/activity.fit           a FIT file rebuilt from them, for an activity that has samples
rides/<key>/original.<ext>         the file as it was imported or downloaded: fit, gpx or tcx
rides/<key>/original-<n>.<ext>     further files held for the same activity, numbered from 1
rides/<key>/tables/<name>.jsonl    swim lengths, strength sets and similar
```

El índice es la última entrada que se escribe, así que lista lo que contiene el archivo. Una actividad sin muestras no tiene archivo FIT. Las tablas derivadas, de identidad o de dispositivos se dejan fuera, así que la clave privada de un ordenador vinculado nunca está en el archivo. Qué tabla va dónde se lee de la propia declaración de tablas del motor y no se lista aquí.

### Cifrada

Un zip de entradas almacenadas, sin comprimir. Contiene el registro sellado, un archivo sellado por cada mes de actividades, la lista sellada de meses, y los archivos de bienestar y de actividad. No tiene `library.json`, nada en él se puede leer, y hace falta la clave de recuperación para crearlo.

### Cómo los distingue Veloq

Veloq lee el listado del zip y nunca su nombre:

| El listado contiene | Es |
|---|---|
| `library.json` | Una exportación de biblioteca descifrada |
| Una entrada que termina en `.sealed` | Una exportación de biblioteca cifrada |
| Exactamente una entrada, `record.json` | Una copia de seguridad de registro |
| Un solo archivo que empieza por `VQSEALED` y no es un zip | Un registro sellado |
| Cualquier otra cosa | Grabaciones, que lee la importación de archivos |

Una actividad se guarda bajo la clave con la que se exportó, así que importar el mismo archivo dos veces no guarda nada la segunda vez. Un archivo que contiene filas que nadie declaró no escribe nada: solo se vuelven a leer las tablas que nombra el motor.

## Una actividad, una ruta o una sección

Cada página tiene una exportación. Una actividad da GPX y FIT, una ruta o una sección da GPX y un recorrido FIT. Una sesión de fuerza da además JSON y CSV.

- **GPX** es GPX 1.1. La latitud y la longitud llevan seis decimales y la elevación se escribe donde se tiene. Los puntos no llevan hora propia. El inicio de la actividad está en los metadatos del archivo, y la hora de la exportación en su descripción.
- **FIT** de una actividad es el archivo original cuando Veloq tiene uno que pasó su comprobación y el recorte de casa no cortó el trazado, con los mensajes que te describen a ti o a tu reloj quitados: perfil de usuario, zonas y ajustes. Los números de serie y los de sensores se dejan en blanco. Los registros, vueltas, sesiones y campos de desarrollador se quedan como se escribieron. Si no, se reconstruye a partir de las filas guardadas. El propio original conservado, con todos los mensajes, está en las exportaciones de biblioteca descifrada y cifrada.

Un original conservado no contiene las ediciones que haces en Veloq, como un nombre nuevo o un deporte distinto. La línea FIT de la hoja de exportación dice qué archivo vas a obtener, antes de compartir.
- Un **recorrido FIT** de una ruta o una sección contiene la línea, con un punto de Salida y uno de Llegada.

En un iPhone el archivo va a la hoja de compartir. En Android eliges Compartir o Guardar en el dispositivo.

## Archivos de copia de seguridad que acepta una restauración

| Extensión | Qué es | Se reconoce por sus primeros bytes |
|---|---|---|
| `.sealed` | Un registro sellado, la copia de seguridad actual | Las letras `VQSEALED` |
| `.zip` | Una copia de seguridad de registro en claro de la versión anterior, que todavía se lee | Una cabecera de zip |
| `.veloq` | La copia más antigua, un archivo JSON de ajustes | Una `{` |
| `.veloqdb` | Una copia de la base de datos, convertida al restaurar | La cabecera de SQLite |

Un archivo suelto restaurado por sí solo trae nombres, secciones y ajustes. Las actividades vienen de los archivos que tiene al lado, así que configura el destino de donde vino en **{{label backup.sectionDestinations}}** y luego restaura por **{{label backup.history}}** para recuperarlas.

Un archivo `.veloqdb` es una copia de la base de datos, y sus actividades no están en la restauración. Con intervals.icu conectado se descargan de nuevo desde allí, así que conserva el archivo hasta que hayan vuelto. Sin intervals.icu no se traen en absoluto, y la restauración lo dice.

## Archivos masivos por un vínculo

El motor también puede escribir un zip con un archivo GPX por actividad, un zip con un archivo FIT por actividad, y un CSV con una fila por actividad. La hoja de exportación de la app ofrece las dos formas de arriba y ninguna de estas. Los zips de GPX y FIT aplican el recorte de casa igual que una exportación individual.
