---
title: Cómo se sellan las copias de seguridad
description: De qué está hecho un archivo de copia sellado, qué claves lo abren, cuándo se escribe una copia y cuánto tiempo guarda cada destino las antiguas.
sidebar:
  order: 1
translatedFrom: f3d9b18d895e35a07840c0ffea11ebba847cb92c
claims:
  - says: Every encrypted file starts with the eight letters VQSEALED, a format version and a header length, then a JSON header, then the encrypted body.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/seal/mod.rs#MAGIC
  - says: The body is encrypted with AES-256-GCM under a random data key, and the whole header is authenticated with it.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/seal/layout.rs#Aes256Gcm
  - says: The data key is wrapped once under the recovery key, with Argon2id, and once under the platform key, with HKDF-SHA256.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/seal/platform.rs#INFO_LABEL
  - says: A reader refuses a header that asks for more memory, passes or lanes than the format allows.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/seal/layout.rs#MAX_M_KIB
  - says: Changing the recovery key makes a whole new data key and key id, and the old recovery key opens nothing sealed under the new one.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/seal/backup_key.rs#make_backup_key_with
  - says: The recovery key is 16 random bytes written as 26 letters and digits, and spaces, hyphens and letter case do not matter when it is typed.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/seal/backup_key.rs#normalise_recovery_key
  - says: A sealed backup file is one of five kinds, a record, a month of activities, the list of those months, the wellness rows and the recorded strength sessions.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/seal/layout.rs#Kind
  - says: A month of activities, the list of months, the wellness rows and the strength sessions carry no wraps, and name their key by its id.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/seal/pack.rs#pack_name
  - says: Backups are written and sent only once the recovery key is saved.
    proof: src/features/settings/lib/autobackup/autoBackup.ts#SEAL_WITHHELD
  - says: A run is throttled to one a day, and on opening the app a run starts when the last is more than seven days old or a copy is still owed.
    proof: src/features/settings/lib/autobackup/autoBackup.ts#STALE_INTERVAL_MS
  - says: Each record copy is downloaded again and compared by size and SHA-256 before it counts.
    proof: src/features/settings/lib/autobackup/autoBackup.ts#verifyCarrierCopy
  - says: Each month of activities is sent with a check too.
    proof: src/features/settings/lib/autobackup/ridePacks.ts#putVerified
  - says: The record copy written on the phone each run is carried by the iPhone device backup, and Android's own backup is off for the app.
    proof: src/shared/storage/platformRecord.ts#PLATFORM_RECORD_FILE
  - says: What a backup holds is chosen in three scopes, and the defaults differ between Android and iPhone.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/seal/scope_choice.rs#default_on
  - says: No backup carries the coordinates of the export home, only that one was set.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/record_backup.rs#EXPORT_HOME
  - says: Google Drive and iCloud Drive prune old copies, WebDAV and folders do not.
    proof: src/features/settings/lib/autobackup/backends/retention.ts#backupsToPrune
  - says: A plain zip an earlier version left on a destination stays there until you delete it in the backup history.
    proof: src/features/settings/lib/backup/deleteBackupEntry.ts#deleteActionFor
  - says: The file kinds the app restores are .sealed, .zip, .veloq and .veloqdb, told apart by their first bytes.
    proof: src/features/settings/lib/backup/backupFileKind.ts#SIGNATURES
---

Una copia de seguridad se sella antes de salir del teléfono. Esta página dice qué significa eso, para que puedas juzgarlo, y qué hace Veloq con las copias.

Activas las copias, eliges adónde van y guardas la clave de recuperación en **{{label backup.title}}**, a la que llegas desde Ajustes, en {{label settings.groupKeeps}}.

{{walk settings-backup}}

## Dos claves, una clave de datos

Cada copia se cifra con una **clave de datos** aleatoria, creada una vez para tu biblioteca. La clave de datos nunca se guarda a la vista. Se guarda envuelta, es decir, cifrada con otra clave, y una copia puede llevar dos envolturas:

| Envoltura | La abre | Se hace con |
|---|---|---|
| Recuperación | La clave de recuperación que escribiste o pegaste | Argon2id, y luego AES-256-GCM |
| Plataforma | Una clave aleatoria que guarda para ti la cuenta de tu propio teléfono | HKDF-SHA256, y luego AES-256-GCM |

La clave de la plataforma vive en el llavero de iCloud en un iPhone, y en el Block Store de Google en Android donde hay copia cifrada de extremo a extremo. Existe para que una restauración en un teléfono nuevo con la sesión iniciada en la misma cuenta no necesite escribir nada. Veloq la prueba primero en silencio y pide la clave de recuperación cuando no abre el archivo. No se puede usar en un ordenador, ahí solo sirve la clave de recuperación.

Cambiar tu clave de recuperación crea una clave de datos completamente nueva, así que la clave de recuperación antigua no abre nada de lo sellado desde entonces. Todo se vuelve a cifrar con la clave nueva y se vuelve a enviar a cada destino. Un archivo hecho con la clave antigua sigue necesitando la clave antigua.

### La clave de recuperación

Son 16 bytes aleatorios, mostrados como 26 letras y dígitos (de la A a la Z y del 2 al 7) en grupos de cuatro con un último grupo de dos. Al escribirla de nuevo se ignoran los espacios, los guiones y las mayúsculas. Se muestra después de que el propio bloqueo del teléfono confirme que eres tú, con Face ID, Touch ID, una huella o el PIN del teléfono, donde el teléfono tiene un bloqueo, y **{{label backup.recoveryKeyChange}}** crea una nueva.

No se escribe ni se envía ninguna copia hasta que la clave está guardada, así que una copia nunca se sella con una clave que no podrías recuperar. Un teléfono que tenía la copia automática activada y ninguna clave guardada muestra **{{label backup.pausedForKey}}** hasta que la guardes.

| Tienes | Resultado |
|---|---|
| La clave de recuperación y una copia | Se restaura en cualquier teléfono, o se abre en un ordenador |
| Un teléfono antiguo que todavía funciona | Cambia ahí la clave de recuperación y haz otra copia |
| Ninguna clave de recuperación | No se puede abrir con la envoltura de recuperación. Nadie guarda una de repuesto |

Si una restauración sin la clave de recuperación se abre con la clave de la plataforma no se ha probado en dispositivos para esta página, y no se promete aquí.

## El archivo

Un archivo sellado tiene esta estructura:

| Parte | Tamaño | Contiene |
|---|---|---|
| Número mágico | 8 bytes | Las letras `VQSEALED` |
| Versión del formato | 2 bytes | 1 |
| Longitud de la cabecera | 4 bytes | Little-endian, hasta 64 KiB |
| Cabecera | la que indique | JSON: el tipo, los ajustes de derivación de clave, el cifrado, el id de la clave, las envolturas y el nonce y la codificación de la carga |
| Cuerpo | el resto | La carga, cifrada con AES-256-GCM |

Toda la cabecera se autentica junto con el cuerpo, así que cambiar cualquier campo hace que el archivo falle antes de leer un solo byte. La derivación de clave pide {{fact seal.memoryMiB}} MiB de memoria, {{fact seal.passes}} pasadas y {{fact seal.lanes}} carril. Un lector rechaza una cabecera que pida más de {{fact seal.mostMemoryMiB}} MiB, {{fact seal.mostPasses}} pasadas o {{fact seal.mostLanes}} carriles, porque la cabecera se lee antes de comprobar nada de lo que contiene. [Archivos que Veloq lee y escribe](../file-formats/) tiene la estructura a nivel de byte de lo que contiene el cuerpo.

### Cinco tipos de archivo

| Tipo | Contiene | Lleva las envolturas |
|---|---|---|
| Registro | Tus nombres, secciones y ajustes | Sí |
| Mes de actividades | Un mes natural de actividades | No |
| Lista de meses | Qué meses tiene un destino | No |
| Bienestar | Filas de sueño, frecuencia cardiaca en reposo, VFC y peso, y tu nombre, sexo y fecha de nacimiento | No |
| Actividad | Las sesiones de fuerza que grabaste | No |

Solo el registro lleva las envolturas. Los otros cuatro se cifran con la misma clave de datos y la nombran por su id, así que un destino guarda una copia de las envolturas y no una por archivo. La consecuencia es que el registro tiene que estar junto a las actividades: un mes de actividades solo no se puede abrir.

Los nombres siguen el mismo patrón. El registro es `veloq-backup-YYYY-MM-DD-HHMMSS.sealed`. Los demás llevan el id de la clave, escrito en letras minúsculas y dígitos: `veloq-pack-<key id>-YYYY-MM.sealed` para un mes, `veloq-packs-<key id>.manifest.sealed` para la lista, `veloq-wellness-<key id>.sealed` y `veloq-activity-<key id>.sealed`.

## Qué contiene una copia

Eliges tres ámbitos en **{{label backup.sectionDestinations}}**, en **{{label backup.sectionWhat}}**:

| Ámbito | Contiene | En Android | En iPhone |
|---|---|---|---|
| {{label backup.scopeMetadata}} | Nombres y ediciones de secciones, ajustes | Siempre | Siempre |
| {{label backup.scopeActivity}} | Archivos de actividad, flujos y las cifras calculadas a partir de ellos | Activado | Desactivado, salvo donde el teléfono ya envió actividades |
| {{label backup.scopeWellness}} | Sueño, frecuencia cardiaca en reposo, VFC, peso | Activado | Desactivado |

Esos son los valores por defecto antes de que elijas. En ninguna copia entran nunca: las credenciales y las claves, las elecciones de Garmin, el permiso de subida, hasta dónde se ha leído cada fuente de salud, el estado de Novedades y de la tarjeta de apoyo, la hora de la última sincronización y las coordenadas de tu casa de exportación. La copia dice solo que se fijó una casa y su radio, así que tras una restauración fijas la casa de nuevo.

## Cuándo se escribe una copia

- Tras una sincronización y cuando la app pasa a segundo plano, como máximo una vez cada 24 horas.
- Al abrir la app, cuando la copia automática está activada y la última copia tiene más de 7 días, o cuando todavía se debe una copia.
- Al reconectar, solo para enviar una copia que todavía se debe.
- Cuando activas **{{label backup.autoBackup}}**, de inmediato.

No hay un horario nocturno: la app tiene que haber estado abierta. Cada copia de registro se vuelve a leer luego desde el destino y se compara por tamaño y SHA-256 con lo que se envió, y una copia que difiere no cuenta como copia de seguridad y se envía otra vez. Un mes de actividades se envía con su propia comprobación. Un destino que falló se reintenta solo.

## Adónde van las copias

Cada ejecución también escribe el registro en el propio teléfono, reemplazando el último. La copia de seguridad propia de un iPhone lleva ese archivo, así que un teléfono configurado a partir de ella lo encuentra. La copia propia de Android está desactivada para Veloq y no lleva nada.

| Destino | Contiene | Copias antiguas |
|---|---|---|
| Una carpeta | Todos los ámbitos elegidos, salvo una carpeta dentro de iCloud Drive, que toma solo nombres, secciones y ajustes | Se conservan |
| Google Drive (Android) | Todos los ámbitos elegidos, en una carpeta oculta que solo Veloq puede abrir | Se podan |
| iCloud Drive (iPhone) | Solo nombres, secciones y ajustes | Se podan |
| WebDAV, como Nextcloud | Todos los ámbitos elegidos, en una carpeta llamada Veloq | Se conservan |

iCloud Drive toma solo nombres, secciones y ajustes. Activar los datos de actividad o el bienestar en un iPhone detiene las copias de iCloud, tras una advertencia.

Una dirección WebDAV puede empezar por `http://` en cualquier host. La app le pregunta primero al servidor si responde por `https://` y cambia a esa dirección cuando lo hace. Cuando solo responde por `http://`, la app avisa de que la contraseña viaja sin cifrar. Las copias nuevas se cifran antes de salir del teléfono de cualquier modo.

### Qué conserva la poda

Google Drive e iCloud Drive son almacenamiento que no puedes explorar en la app, así que una copia al día los haría crecer sin fin. Tras cada ejecución conservan, y borran el resto:

- las {{fact backup.keepNewest}} copias más recientes;
- la copia más reciente de cada una de las {{fact backup.keepWeeks}} semanas más recientes que tengan una, con las semanas empezando en lunes;
- la copia más reciente de cada uno de los {{fact backup.keepMonths}} meses más recientes que tengan una.

Cuenta las semanas y los meses que tienen una copia, no las semanas naturales, así que un hueco largo no te cuesta las copias de uno y otro lado. La copia recién escrita nunca se borra, y una ejecución cuya propia copia no está en el listado no borra nada. Las carpetas y WebDAV crecen hasta que las ordenes tú.

### Copias antiguas en claro

La versión anterior escribía zips sin cifrar. Veloq no los borra por ti, porque nada en el teléfono prueba qué zips escribió. Se quedan en el destino, legibles por cualquiera con acceso a ese lugar, hasta que los borres. Abre el historial de copias, elige una copia en claro y bórrala. Donde el historial no ofrece borrar, quita el archivo con la app propia del destino. Los zips en claro todavía se leen: una restauración acepta `.sealed`, `.zip`, el antiguo archivo de ajustes `.veloq` y la antigua copia de la base de datos `.veloqdb`.

## Datos de salud

Antes de que una copia sellada que contiene datos de Health Connect o de Apple Health vaya a ningún sitio, la app pregunta una vez por cada uno de los dos, y no envía nada hasta que aceptes.
