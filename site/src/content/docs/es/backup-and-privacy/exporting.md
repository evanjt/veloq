---
title: Exportar tus datos
description: Sacar tu biblioteca en un solo archivo, cifrado o abierto, y qué contiene cada uno.
sidebar:
  order: 5
translatedFrom: 0642d804b6543b8aa953c75b430147963448a07c
claims:
  - says: Export saves everything as a .zip, either encrypted or decrypted.
    proof: src/features/settings/components/ExportFormSheet.tsx
  - says: An encrypted export opens in Veloq on another phone, or on a computer with the recovery key.
    proof: src/i18n/locales/en-GB.json#exportEncryptedDetail
  - says: A decrypted export holds activities as open FIT files and the record as readable JSON, untrimmed, with the home location.
    proof: src/i18n/locales/en-GB.json#decryptedWarning
  - says: The export sheet opens whether or not the recovery key is saved. Until the key is saved it offers the decrypted export only, and the encrypted one appears once it is.
    proof: src/features/settings/components/ExportFormSheet.tsx#ExportFormSheet
  - says: A decrypted export asks the phone's lock before it is written.
    proof: src/features/settings/lib/backup/backup.ts#exportRecordBackup
---

Una exportación es tu biblioteca completa en un solo .zip, hecho ahora, por ti, para guardarlo o para mudarte.

Abre **{{label backup.sectionExport}}** en **{{label backup.title}}**.

{{walk backup-export}}

Toca **{{label backup.exportBackup}}** y elige una forma. La hoja se abre hayas guardado o no tu clave de recuperación. Hasta que la guardes, solo se ofrece la forma sin cifrar, y se pide el bloqueo del teléfono antes de escribirla. La forma cifrada aparece cuando guardas la clave.

## Cifrada

**{{label backup.exportEncrypted}}** es la forma recomendada. Se abre en Veloq en otro teléfono, o en una computadora con tu clave de recuperación. Quien encuentre el archivo no puede leerlo.

## Sin cifrar

**{{label backup.exportDecrypted}}** es abierta y sin protección. Las actividades son archivos FIT normales y el registro es JSON legible. Veloq te avisa, porque el archivo contiene la ubicación de tu casa y los recorridos sin recortar, y quien lo tenga puede leer tu entrenamiento. Elígela cuando otro programa tenga que leer el archivo, y mantenla en privado.

La página **{{label backup.exportOpenGuide}}** está en el sitio: [abrir una exportación en tu computadora](/open-export/).

## Cuál es una copia de seguridad

Una exportación no es un calendario. Es una copia que hiciste un día. Para una copia que se mantiene al día sola, usa la [copia de seguridad automática](../in-five-minutes/).

## Algo que debes saber sobre tu casa

Una exportación es una copia completa. No acorta los recorridos. [Dejar tu casa fuera](../leaving-home-out/) dice qué exportaciones sí lo hacen.
