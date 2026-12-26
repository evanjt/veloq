---
title: La chiave di ripristino
description: Cos'è la chiave di ripristino, dove tenerla e cosa succede se la perdi.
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

I tuoi back-up sono sigillati. La chiave di ripristino è ciò che li apre su un telefono che non ha mai visto la tua libreria.

Apri **{{label backup.sectionRecoveryKey}}** sotto **{{label backup.title}}**.

{{walk backup-recovery-key}}

{{diagram backup-key-opens-backup}}

## Mostrarla

La chiave viene mostrata dopo che il telefono conferma che sei tu, con il blocco che usi già. Se annulli, **{{label backup.recoveryKeyUnlock}}** chiede di nuovo. La chiave è una serie di gruppi brevi, e puoi riscriverla con o senza gli spazi.

## Conservarla

Scegli quello che troverai tra un anno:

- **{{label backup.recoveryKeyCopy}}** la mette negli appunti, per incollarla altrove. Ad Android viene detto che il testo è sensibile, quindi non compare nelle anteprime. Su iPhone resta fuori dagli altri tuoi dispositivi e viene rimossa dopo due minuti. Android non ha un timer simile, quindi la chiave resta lì finché non copi qualcos'altro.
- **{{label backup.recoveryKeySavePasswordManager}}** la passa al tuo gestore di password.
- **{{label backup.recoveryKeySaveFile}}** scrive un piccolo file di testo che puoi mandare a te stesso o stampare. Veloq cancella la sua copia quando salvi il file sul telefono o esci. Se lo mandi tramite un'altra app, la copia viene cancellata la prossima volta che Veloq è in primo piano, un minuto o più dopo, così l'altra app ha il tempo di leggerla. Le versioni più vecchie lasciavano una copia nella cache, e Veloq la rimuove all'avvio.

Tienila in un posto diverso dal telefono. Una chiave che vive solo sul telefono che perdi non è una chiave di ripristino.

La voce nel gestore di password e il file riportano il giorno in cui la chiave è stata creata. Una chiave creata in un altro giorno viene salvata come voce nuova, quindi non sostituisce quella che hai già.

## Dire a Veloq che l'hai fatto

Tocca **{{label backup.recoveryKeyIveSaved}}** quando la chiave è in un posto dove la ritroverai. Veloq ti crede sulla parola e va avanti, e i back-up che aspettavano la chiave vengono rilasciati. Non devi dimostrare niente.

Se prima vuoi essere sicuro che la copia sia leggibile, tocca **{{label backup.recoveryKeyCheckCopy}}**. Veloq ti chiede due gruppi della chiave. Un gruppo sbagliato ti chiede di controllare e riprovare, e non si perde nulla. In quel passaggio puoi anche toccare **{{label backup.recoveryKeySkip}}** per segnare la chiave come salvata senza scriverli. Un back-up non si può comunque aprire su un telefono nuovo senza la chiave, quindi tieni la copia.

## Se la perdi

Un back-up sigillato con una chiave che nessuno ha non si può aprire. Veloq non può reimpostare né recuperare la chiave, quindi l'esito dipende da cosa ti è rimasto.

**Se hai ancora questo telefono**, la chiave si può sostituire. Tocca **{{label backup.recoveryKeyChange}}**, dopo che il blocco del telefono conferma che sei tu. Viene creata e mostrata una chiave nuova. I back-up continuano a usare la vecchia finché non salvi la nuova, quindi tieni la vecchia fino ad allora e non buttarla quando tocchi Change. Quando la nuova è salvata, tutto viene cifrato di nuovo con essa e inviato di nuovo a ogni destinazione, e i vecchi back-up lì vengono rimossi una volta confermati i nuovi. La vecchia chiave non apre nulla di ciò che viene creato dopo. Un file che hai già esportato o copiato altrove si apre ancora con la vecchia chiave, quindi tieni la vecchia finché quei file non ci sono più.

**Se perdi sia questo telefono sia la chiave**, nessuno può aprire il back-up, Veloq compreso. È definitivo. Ripartiresti dai servizi e dai file da cui provenivano le tue attività.

Se un ripristino chiede la chiave e tu non ce l'hai, **{{label backup.recoveryKeyNoKey}}** dice dove cercare. Apri Veloq sul vecchio telefono se ce l'hai ancora, oppure controlla il tuo gestore di password e i file salvati. Se in nessuno c'è la chiave, nessuno può aprire quel back-up, Veloq compreso.
