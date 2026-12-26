---
title: Back-up e privacy
description: Mettere al sicuro la libreria, spostarla su un altro telefono, portarla fuori ed eliminarla.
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

La tua libreria vive sul tuo telefono, quindi il telefono è l'unica copia finché non ne fai un'altra. Questo argomento spiega come farne una, come riaverla, come portarla fuori e come eliminarla.

Qui non serve nessun account con noi. Non teniamo i tuoi allenamenti. Il posto dove va un back-up lo scegli tu.

## Parti da qui

- [In cinque minuti](in-five-minutes/): la schermata Backup & restore, e l'unica cosa che ti chiede per prima.
- [La chiave di recupero](recovery-key/): cos'è, dove tenerla e cosa succede senza.
- [Passare a un altro telefono](moving-phones/): riavere la tua libreria.
- [Se perdi il telefono](if-your-phone-is-lost/): cosa spegnere, e in quale ordine, quando il telefono non c'è più.
- [Esportare i tuoi dati](exporting/): un file che puoi conservare, aprire su un computer o dare a qualcuno.
- [Lasciare fuori casa](leaving-home-out/): tenere il posto dove abiti fuori da un tracciato condiviso.
- [Eliminare i tuoi dati](deleting/): uscire dall'account e cancellare la libreria.
- [Il certificato di un server di casa](home-server-certificate/): fidarsi del certificato di un server WebDAV o Nextcloud a casa.
- [Quando qualcosa va storto](when-something-goes-wrong/): i messaggi che un back-up può dare e cosa significa ciascuno.
