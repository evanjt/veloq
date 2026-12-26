---
title: Se perdi il telefono
description: Cosa spegnere, e in quale ordine, quando si perde o si ruba un telefono con la tua libreria dentro.
sidebar:
  order: 9
translatedFrom: 2c85a7474d4ba052aa2a597688cc562942ffee26
claims:
  - says: Nobody can reach into a lost phone from outside, Veloq included.
    proof: site/static/privacy/index.html
  - says: Find My and Find My Device are the platform's own services. Erasing the phone removes Veloq and the library on it.
    proof: site/static/privacy/index.html
  - says: Removing Veloq in intervals.icu settings stops the phone reading your account, and does not delete your activities there.
    proof: site/static/privacy/index.html
  - says: The WebDAV login for automatic backup is kept on the phone, so a new password stops it writing there.
    proof: src/features/settings/lib/autobackup/backends/webdavBackend.ts
  - says: Removing Veloq at Google gives back the Drive access automatic backup uses. Backups already written stay in Drive.
    proof: src/features/settings/lib/autobackup/backends/googleDriveBackend.ts#forgetGoogleDrive
  - says: A Garmin Personal key signs the phone in to Garmin, and is deleted at Garmin.
    proof: src/features/auth/lib/garminSignIn.ts
  - says: A computer linked to the phone stays linked until it is unlinked on that computer.
    proof: web/connect/UnlinkDialog.tsx
  - says: A restore brings back the library from a destination you set up, or from a backup file.
    proof: src/features/settings/components/backup/BackupRestore.tsx
  - says: Changing the recovery key keeps the old key in use until the new one is saved.
    proof: src/features/settings/lib/backup/backupKey.ts#changeRecoveryKey
  - says: A file exported or copied before the change still opens with the old key.
    proof: src/i18n/locales/en-GB.json#recoveryKeyChangeMessage
  - says: A lost recovery key leaves nobody able to open the backups it sealed, Veloq included.
    proof: src/i18n/locales/en-GB.json#recoveryKeyLostFinal
  - says: On a first launch, Start without it begins an empty library, and activities come back from the sources you connect.
    proof: src/i18n/locales/en-GB.json#recoveryKeyStartWithoutNote
---

Fai questi passi in ordine. Ognuno chiude fuori un posto che il telefono perso può ancora raggiungere. Prima viene il telefono stesso, perché solo la piattaforma può raggiungerlo.

## In ordine

1. **Blocca o cancella il telefono.** Usa Find My su un iPhone, o Find My Device su Android. Cancellare il telefono rimuove Veloq e la libreria che contiene.
2. **Rimuovi Veloq nelle impostazioni di intervals.icu.** Finché non lo fai, il telefono può leggere il tuo account. Le tue attività restano in intervals.icu, intatte.
3. **Cambia la password sul tuo server WebDAV.** Salta questo passo se non facevi back-up su un server WebDAV. Il back-up automatico tiene le credenziali sul telefono.
4. **Rimuovi Veloq dal tuo account Google.** Salta questo passo se non facevi back-up su Google Drive. I back-up già scritti restano nel tuo Drive finché non li elimini.
5. **Elimina la chiave Garmin su Garmin.** Salta questo passo se non hai fatto l'accesso a Garmin con una chiave. La chiave è conservata sul telefono.
6. **Scollega il vecchio telefono su ogni computer.** Apri l'elenco dei dispositivi in [Connect](../../connect/linking-a-computer/) su ogni computer che era collegato, e scollega lì il telefono.
7. **Ripristina sul telefono nuovo.** Accedi, poi segui [Passare a un altro telefono](../moving-phones/). Ripristina quando il telefono perso non può più scrivere nel tuo back-up.
8. **Sostituisci la chiave di recupero se era sul telefono perso.** Crea una chiave nuova dopo il ripristino. I back-up continuano a usare la chiave vecchia finché la nuova non è salvata. Un file che hai esportato o copiato altrove si apre ancora con la chiave vecchia.

## Cosa non si può annullare

Nessuno può intervenire dall'esterno su un telefono perso. Veloq non può cancellarlo, bloccarlo o fermarlo da qui. I passi sopra chiudono fuori ciò che il telefono può raggiungere. Non tolgono ciò che il telefono contiene già.

Se la chiave di recupero era solo sul telefono perso, nessuno può aprire i back-up che ha sigillato. Veloq compreso.

## Ricominciare senza la chiave

Su un telefono nuovo, Veloq chiede la chiave di recupero quando trova un back-up sigillato. Se non ce l'hai, scegli **I don't have this key**, poi **Start without it**. Veloq parte con una libreria vuota e non viene eliminato niente. Le attività tornano da intervals.icu e dalle altre fonti che colleghi. Le modifiche, i nomi delle sezioni e le impostazioni che erano solo in quel back-up no. Il back-up resta dov'è, quindi una chiave ritrovata più tardi può ancora aprirlo dalle Impostazioni.
