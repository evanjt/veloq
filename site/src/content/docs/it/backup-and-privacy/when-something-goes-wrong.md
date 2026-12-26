---
title: Quando qualcosa va storto
description: Cosa significano i messaggi di back-up e ripristino, e cosa fare in ciascun caso.
sidebar:
  order: 8
translatedFrom: 7b6635bd70463dba5a1b765c50c1e8dc372394dc
claims:
  - says: A failed backup says why on the Backup & restore screen, with the time of the last failed attempt.
    proof: src/features/settings/lib/backup/backupFailure.ts
  - says: A server that did not respond or could not be reached is tried again later.
    proof: src/i18n/locales/en-GB.json#backupFailedServer
  - says: A wrong key does not open a backup, and nothing is changed.
    proof: src/i18n/locales/en-GB.json#recoveryKeyWrong
  - says: A destination that has not answered for three days is named on the Backup & restore screen with the day it last answered.
    proof: src/features/settings/components/BackupStatusLine.tsx
---

Apri **{{label backup.title}}**. Un errore compare sulla destinazione che ha fallito, con il giorno dell'ultimo tentativo.

{{walk settings-backup}}

## I back-up sono in pausa

**{{label backup.pausedForKey}}.** Apri [la chiave di recupero](../recovery-key/) e salvala.

## Una destinazione viene rifiutata

- **The server rejected your username or password.** Modifica la destinazione e prova di nuovo la connessione.
- **The server could not find the backup folder.** L'indirizzo del server è sbagliato. Controllalo.
- **The server has no space left.** Libera un po' di spazio, oppure scegli un'altra destinazione.
- **Google Drive needs you to sign in again.** Tocca **{{label backup.carrierGoogleDriveSignIn}}** accanto a Google Drive.
- **Veloq can no longer reach the backup folder.** Scegli di nuovo la cartella.
- **Veloq could not write the backup on this phone.** Il telefono è pieno. Libera spazio, poi rifai il back-up.

## Riproverà

**The server did not respond** e **Veloq could not reach the server** non sono colpa tua e non richiedono niente da te. Veloq riprova più tardi. Vale lo stesso per un back-up che ha scritto ma non ha potuto rileggere per controllarlo.

Un breve disservizio non viene mostrato. Se una destinazione non risponde da tre giorni o più, la schermata Backup & restore la nomina su una riga a sé con il giorno in cui ha risposto l'ultima volta, e l'errore compare su quella destinazione. La riga in alto nomina solo i posti che hanno la copia più recente. Quando la destinazione risponde di nuovo, la sua riga e l'errore spariscono. La riga del back-up nella schermata dei lavori in background dà la stessa risposta: aspetta finché una copia è dovuta e ti chiede qualcosa solo per un errore che questa schermata nomina.

## Un ripristino non è andato a buon fine

- **That key doesn't open this backup.** La chiave che hai digitato non è quella che l'ha sigillato. Se hai cambiato la chiave, il back-up potrebbe essere precedente. Prova la vecchia.
- **This backup belongs to a different account.** Accedi a quell'account per ripristinarlo.
- **The backup file is empty or missing.** Il file non è arrivato per intero. Scaricalo di nuovo.

Di un ripristino interrotto non viene applicato nulla. Riprende da solo al prossimo avvio, oppure puoi scegliere **{{label backup.discardImport}}** e la tua libreria resta com'è.
