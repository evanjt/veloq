---
title: La clave de recuperación
description: Qué es la clave de recuperación, dónde guardarla y qué pasa si la pierdes.
sidebar:
  order: 3
translatedFrom: a775a445f211d564d30f2c1528ebb430234bac3c
claims:
  - says: The key is shown only after the device confirms it is you, and a refusal leaves Unlock to try again.
    proof: src/features/settings/components/RecoveryKeyScreen.tsx#RecoveryKeyScreen
  - says: The key can be copied, saved to a password manager, or saved as a file, and is marked saved when you tap I've saved it, on your word. Typing two of its groups back is an optional check of your copy.
    proof: src/features/settings/components/RecoveryKeyScreen.tsx#markSaved
  - says: Copying the key marks it sensitive on Android, and on iPhone keeps it off other devices and removes it from the clipboard after two minutes.
    proof: src/features/settings/components/RecoveryKeyScreen.tsx#KEY_CLIPBOARD_LIFE_MS
  - says: The key file is written to a folder of its own and deleted at once when you save it to the phone or back out, or the next time Veloq is in front a minute after you shared it, and any copy an older version left is removed at launch.
    proof: src/shared/native/shareFile.ts#shareSecretText
  - says: Saving the key marks it saved on your word, with no check needed, which releases the backups that were waiting for it.
    proof: src/features/settings/lib/backup/backupKey.ts#markRecoverySaved
  - says: Changing the key makes a new key, and backups keep using the old key until the new one is saved. Then everything is encrypted again under the new key, the old key opens nothing made after that, and a file already exported or copied elsewhere still opens with the old key.
    proof: src/features/settings/lib/backup/backupKey.ts#changeRecoveryKey
  - says: The device's own lock is asked before the key is changed.
    proof: src/features/settings/lib/backup/backupKey.ts#changeRecoveryKey
  - says: A backup file asks for the key when it is restored.
    proof: src/i18n/locales/en-GB.json#recoveryKeyPromptBody
  - says: Veloq cannot reset or recover the key, because the key is made on the phone and the backup is sealed under it.
    proof: src/features/settings/lib/backup/backupKey.ts#makeSealedKey
  - says: With the phone in hand, Change makes a new key, and the backups are encrypted again under it once you save it.
    proof: src/features/settings/lib/backup/backupKey.ts#changeRecoveryKey
  - says: Losing both the phone and the key leaves nobody able to open the backup, Veloq included.
    proof: src/features/settings/lib/backup/backupKey.ts#sealUnder
  - says: Activities come back from the services they were synced from after a restore.
    proof: src/i18n/locales/en-GB.json#scopeMetadataCaptionFrom
---

Tus copias de seguridad están selladas. La clave de recuperación es lo que las abre en un teléfono que nunca ha visto tu biblioteca.

Abre **{{label backup.sectionRecoveryKey}}** en **{{label backup.title}}**.

{{walk backup-recovery-key}}

{{diagram backup-key-opens-backup}}

## Mostrarla

La clave se muestra cuando el teléfono confirma que eres tú, con el bloqueo que ya usas. Si cancelas, **{{label backup.recoveryKeyUnlock}}** vuelve a pedirlo. La clave es una serie de grupos cortos, y puedes escribirla de nuevo con o sin los espacios.

## Guardarla

Elige el sitio donde la vas a encontrar dentro de un año:

- **{{label backup.recoveryKeyCopy}}** la pone en el portapapeles, para pegarla en otro sitio. A Android se le avisa de que el texto es sensible, así que se oculta en las vistas previas. En iPhone no pasa a tus otros dispositivos y se borra a los dos minutos. Android no tiene ese temporizador, así que la clave sigue ahí hasta que copies otra cosa.
- **{{label backup.recoveryKeySavePasswordManager}}** se la entrega a tu gestor de contraseñas.
- **{{label backup.recoveryKeySaveFile}}** escribe un pequeño archivo de texto que puedes enviarte o imprimir. Veloq borra su copia cuando guardas el archivo en el teléfono o sales. Cuando lo envías con otra app, la copia se borra la próxima vez que Veloq esté en primer plano, un minuto o más después, para que la otra app tenga tiempo de leerla. Las versiones anteriores dejaban una copia en la caché, y Veloq la elimina al arrancar.

Guárdala en un sitio que no sea el teléfono. Una clave que solo vive en el teléfono que pierdes no es una clave de recuperación.

La entrada del gestor de contraseñas y el archivo llevan el día en que se creó la clave. Una clave creada otro día se guarda como una entrada nueva, así que no reemplaza la que ya tienes.

## Avisar a Veloq de que lo hiciste

Pulsa **{{label backup.recoveryKeyIveSaved}}** cuando la clave esté en un sitio donde la vas a encontrar. Veloq te cree y sigue, y se liberan las copias que esperaban la clave. No tienes que demostrarlo.

Si antes quieres asegurarte de que la copia se puede leer, pulsa **{{label backup.recoveryKeyCheckCopy}}**. Veloq te pide dos grupos de la clave. Si un grupo es incorrecto, te pide revisar e intentar de nuevo, y no se pierde nada. También puedes pulsar **{{label backup.recoveryKeySkip}}** en ese paso para marcar la clave como guardada sin escribirlos. Aun así, una copia no se puede abrir en un teléfono nuevo sin la clave, así que conserva la copia.

## Si la pierdes

Una copia sellada con una clave que nadie tiene no se puede abrir. Veloq no puede restablecer ni recuperar la clave, así que el resultado depende de lo que aún tengas.

**Si todavía tienes este teléfono**, la clave se puede reemplazar. Pulsa **{{label backup.recoveryKeyChange}}**, después de que el bloqueo de tu teléfono confirme que eres tú. Se crea y se muestra una clave nueva. Las copias siguen usando la clave anterior hasta que guardes la nueva, así que conserva la clave anterior hasta entonces y no la tires al pulsar Cambiar. Cuando la clave nueva esté guardada, todo se cifra de nuevo con ella y se envía otra vez a cada destino, y las copias antiguas de allí se eliminan cuando se confirman las nuevas. La clave anterior no abre nada de lo creado después. Un archivo que ya exportaste o copiaste a otro sitio sigue abriéndose con la clave anterior, así que conserva la anterior hasta que esos archivos ya no existan.

**Si pierdes este teléfono y la clave**, nadie puede abrir la copia, ni siquiera Veloq. Es definitivo. Tendrías que empezar de nuevo desde los servicios y archivos de donde vinieron tus actividades.

Si una restauración te pide la clave y no la tienes, **{{label backup.recoveryKeyNoKey}}** te dice dónde buscar. Abre Veloq en tu teléfono anterior si todavía lo tienes, o revisa tu gestor de contraseñas y tus archivos guardados. Si ninguno tiene la clave, nadie puede abrir esa copia, ni siquiera Veloq.
