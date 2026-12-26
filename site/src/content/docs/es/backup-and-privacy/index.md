---
title: Copia de seguridad y privacidad
description: Mantener tu biblioteca a salvo, pasarla a otro móvil, sacarla y borrarla.
sidebar:
  order: 1
translatedFrom: 9ad05c09df70194a918a457bf33e5f1ba6648bbf
claims:
  - says: Backups, exports and a restore are made on the phone, and a backup is written only to a destination you set up.
    proof: src/features/settings/components/backup/BackupDestinations.tsx
  - says: Nothing leaves the phone as a backup until the recovery key is saved.
    proof: src/features/settings/lib/backup/backupLeadAction.ts#backupLeadAction
  - says: Until the recovery key is saved, an export offers the decrypted file only.
    proof: src/features/settings/components/ExportFormSheet.tsx#ExportFormSheet
---

Tu biblioteca vive en tu móvil, así que tu móvil es la única copia a menos que hagas otra. Este tema explica cómo hacer una, cómo recuperarla, cómo sacarla y cómo borrarla.

Nada de esto necesita una cuenta con nosotros. No guardamos tu entrenamiento. Adónde va una copia es un lugar que eliges tú.

## Empieza aquí

- [En cinco minutos](in-five-minutes/): la pantalla de Copia de seguridad y restauración, y lo único que te pide primero.
- [La clave de recuperación](recovery-key/): qué es, dónde guardarla y qué pasa sin ella.
- [Pasar a otro móvil](moving-phones/): recuperar tu biblioteca.
- [Si pierdes el móvil](if-your-phone-is-lost/): qué apagar, y en qué orden, cuando el móvil ya no está.
- [Exportar tus datos](exporting/): un archivo que puedes guardar, abrir en un ordenador o entregar a alguien.
- [Dejar tu casa fuera](leaving-home-out/): mantener dónde vives fuera de un trazado compartido.
- [Borrar tus datos](deleting/): cerrar sesión y vaciar la biblioteca.
- [El certificado de un servidor doméstico](home-server-certificate/): confiar en el certificado de un servidor WebDAV o Nextcloud de casa.
- [Cuando algo sale mal](when-something-goes-wrong/): los mensajes que puede dar una copia y qué significa cada uno.
