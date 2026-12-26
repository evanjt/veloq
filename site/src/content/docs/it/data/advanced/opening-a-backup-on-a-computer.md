---
title: Aprire un back-up su un computer
description: Leggere un back-up sigillato o un'esportazione cifrata con la chiave di recupero e senza telefono, con il comando veloq-unseal.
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

Non ti servono Veloq né un telefono per leggere un back-up sigillato. Ti servono i file e la chiave di recupero. `veloq-unseal` è un piccolo comando che li apre e scrive le tue attività come file FIT, che la maggior parte dei programmi di allenamento legge.

Legge ciò che contiene una destinazione, quindi prima porta i file sul computer: la cartella **Veloq** di un server WebDAV, la cartella in cui Veloq ha scritto, o un'esportazione cifrata fatta sotto **{{label backup.sectionExport}}**. Un back-up su Google Drive sta in una cartella nascosta che solo Veloq può aprire, quindi per quello fai invece un'esportazione cifrata. [Come si sigillano i back-up](../how-backups-are-sealed/) dice cos'è ogni file.

## Controllare lo scaricamento

Ogni release elenca l'impronta SHA-256 di ogni file che allega in `SHA256SUMS`. Nella cartella dove hai scaricato, controlla i file che hai con:

```text
sha256sum --ignore-missing -c SHA256SUMS
```

Una riga che finisce con `OK` corrisponde al file con cui è stata costruita la release. `FAILED` vuol dire che il file è stato cambiato o danneggiato dopo la pubblicazione, quindi scaricalo di nuovo prima di aprire un back-up con lui.

## Eseguirlo

```text
veloq-unseal [--key-file FILE] INPUT OUTPUT_DIR
```

`INPUT` è una cartella di back-up, uno zip di esportazione cifrata o un file sigillato, e `OUTPUT_DIR` viene creata se non c'è. La chiave di recupero si legge dalla variabile `VELOQ_RECOVERY_KEY`, dal file indicato da `--key-file`, o da un prompt. Non viene mai presa dalla riga di comando, dove l'elenco dei processi e la cronologia della shell la conserverebbero. Spazi, trattini e maiuscole nella chiave non contano.

```text
export VELOQ_RECOVERY_KEY='ABCD EFGH IJKL MNOP QRST UVWX YZ'
veloq-unseal ~/Downloads/veloq-export-2026-12-18.sealed.zip ~/veloq-out
```

La chiave qui sopra è un segnaposto e non apre niente.

## Cosa esce

- Un file per ogni attività, come lo tiene il back-up: l'originale, con la sua estensione (`.fit`, `.gpx`, `.tcx` o `.health.json`). Un'attività senza originale ottiene un file FIT ricostruito dalle righe memorizzate. Un ulteriore file tenuto accanto a un originale esce come `<activity key>-<n>.<extension>`.
- `record.json`: i nomi delle tue sezioni, le modifiche e le impostazioni, letti dal record più recente nella cartella. Una cartella tiene ogni record, quindi lo strumento nomina quello che ha letto e quanti più vecchi ha saltato. Un record sotto un altro id di chiave della stessa chiave di recupero, come lo lascia un ripristino su un telefono nuovo, viene scritto in una cartella a parte chiamata con quell'id di chiave.
- `activity.json`, quando nel back-up ci sono sessioni di forza che hai registrato.
- `wellness.json`, quando nel back-up ci sono righe di benessere.

Un'attività che i pacchetti contengono solo come righe proprie di Veloq non ha né un originale né un file FIT, quindi non viene scritto niente per lei, e il comando le elenca alla fine. Tutto ciò che viene rifiutato, manca, o è contraddetto dall'elenco dei mesi viene stampato come problema, e il comando esce con 1.

## Quando si ferma

| Dice | Vuol dire |
|---|---|
| No sealed record was found | La cartella contiene i pacchetti ma non il record. Il record porta l'involucro della chiave, quindi deve stare accanto a loro |
| The recovery key does not open the sealed record | La chiave è sbagliata, o appartiene a un'altra libreria. Un back-up fatto prima che cambiassi la chiave richiede quella vecchia |
| Holds no sealed objects | L'input non ha dentro nessun file sigillato |

I codici di uscita sono 0 per un'esecuzione pulita, 1 per un problema, e 2 per un uso sbagliato o nessuna chiave.
