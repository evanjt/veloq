---
title: Importare ed esportare da un computer
description: "Trascina una cartella di vecchie attività sulla pagina, oppure porta fuori l'intera libreria: il lavoro lo fa il telefono e tu confermi."
sidebar:
  order: 4
translatedFrom: 862b802f6f46dc1721a68d8ff9ede853f85f5cda
claims:
  - says: Importing needs the import right, and a browser linked without it says so and does nothing on a drop.
    proof: src/i18n/locales/en-GB.json#noRightTitle
  - says: The page reads FIT, GPX and TCX files, folders of them, and every archive and compressed file the phone's import opens, and sends an export's CSV and JSON index files with the activities in its folder.
    proof: web/connect/importFiles.ts
  - says: A whole-library export dropped on the page is restored as one, as it is when picked on the phone.
    proof: modules/veloqrs/rust/veloqrs/src/remote/import.rs#commit
  - says: The phone scans what was sent and shows a preview, and nothing is stored until the athlete confirms.
    proof: src/i18n/locales/en-GB.json#beforeStartBody
  - says: A transfer that breaks resumes where it stopped.
    proof: web/connect/upload.ts
  - says: A half-sent import is dropped after a day, and the phone keeps room free for itself.
    proof: modules/veloqrs/rust/veloqrs/src/remote/import.rs#STALE_AFTER
  - says: An archive over the size cap is built and then refused, so a big library is exported in parts.
    proof: modules/veloqrs/rust/veloqrs/src/remote/import.rs#MAX_BYTES
  - says: A sealed Veloq backup is not imported here; it is opened on the phone.
    proof: src/i18n/locales/en-GB.json#sealed
  - says: The open archive is not trimmed near home, and GPX and FIT files are trimmed as set on the phone.
    proof: web/connect/exportArchive.ts
  - says: The phone builds one export at a time for each device.
    proof: modules/veloqrs/rust/veloqrs/src/remote/export.rs
---

La pagina può mettere file nella tua libreria e portare fuori la libreria. Il telefono si occupa di salvare e scrivere. La pagina è il posto dove scegli e guardi.

Tieni Veloq aperto e in primo piano sul telefono per tutta la durata di entrambe le operazioni. Un trasferimento è una scrittura, e il telefono rifiuta le scritture mentre è bloccato o in secondo piano.

## Importare

Apri **Library**, poi **Import**, oppure trascina i file in un punto qualsiasi della pagina.

{{walk connect-import}}

La pagina accetta file FIT, GPX e TCX, cartelle di file, e gli stessi archivi e file compressi che apre il telefono (ZIP, 7z, TAR, gzip, bzip2, xz e Zstandard), compresa un'esportazione da un altro servizio. In una cartella vengono cercati i file di attività, e gli elenchi CSV e JSON che un'esportazione tiene accanto alle sue attività vanno con loro, così ogni attività conserva il nome che le ha dato l'esportazione. Un'esportazione della libreria di Veloq viene ripristinata per intero, il che sostituisce impostazioni e nomi sul telefono, quindi il collegamento ha bisogno del diritto di modifica oltre a quello di importazione e il ripristino compare come un'unica modifica sotto il computer.

1. Trascina i file. Vanno in coda e per ora non viene inviato nulla.
2. Premi **Start**. La pagina controlla quali file il telefono ha già e invia solo gli altri.
3. Il telefono li analizza e mostra cosa ha trovato: attività nuove, attività che si aggiungono a una che hai già, attività già presenti, file senza attività dentro e file che non si sono potuti leggere. Un file presente due volte nel trascinamento viene contato una volta, e la sua seconda copia viene contata come copia, mai come già presente.
4. Leggi l'anteprima. Premi **Import** per salvarli, oppure esci e non viene salvato nulla.
5. Il risultato elenca ogni file come salvato, salvato accanto a un possibile duplicato, file senza attività o fallito con il motivo del telefono. I file di monitoraggio e di sonno di un orologio non contengono attività, quindi non vengono mai contati come errori. **Open the activities added** ti porta a quelle aggiunte.

Se il collegamento cade a metà, riprende da dove si era fermato. Un'importazione rimasta a metà invio viene scartata dopo un giorno.

### Quando la pagina dice che non può importare

Un browser collegato senza il diritto di importazione dice **{{label connectPage.import.noRightTitle}}**, e un trascinamento non fa nulla.

{{walk connect-import-no-right}}

I diritti si danno sul telefono quando il browser si collega, quindi collegalo di nuovo e consenti le importazioni. Vedi [collegare un computer](../linking-a-computer/).

### Cosa non entra da qui

Un back-up sigillato di Veloq ripristina un'intera libreria, quindi si apre sul telefono in Backup and restore, mai qui. Una sessione di forza entra per conto suo, come allenamento salvato o come sessione terminata.

## Esportare

Apri **Library**, poi **Export**.

{{walk connect-export}}

Scegli una forma:

| Forma | Cosa contiene |
|---|---|
| **{{label connectPage.export.encrypted}}** | Gli stessi oggetti sigillati di un back-up. Per aprirla serve la tua chiave di ripristino. |
| **{{label connectPage.export.decrypted}}** | `library.json`, `record.json`, tabelle e una cartella per ogni attività con i suoi dati, il file FIT e l'originale. |
| **{{label connectPage.export.gpx}}** | Un file GPX per ogni attività che ha un tracciato. |
| **{{label connectPage.export.fit}}** | Un file FIT per ogni attività che ha campioni di dati. |
| **{{label connectPage.export.table}}** | Una riga per ogni attività, come CSV. |

Scegli un periodo e gli sport, oppure arriva da una selezione in Activities per esportare solo quelle. La pagina mostra la dimensione stimata. Premi **{{label connectPage.export.build}}** e scegli dove salvare.

I file GPX e FIT escludono la parte di ogni tracciato vicina a casa, come impostato sul telefono. L'archivio aperto no: contiene i tuoi tracciati non tagliati e la posizione di casa, quindi tieni quel file privato. L'[argomento sul back-up](../../backup-and-privacy/leaving-home-out/) spiega come impostare il raggio.

### Limiti da conoscere

Un'esportazione è al massimo di {{fact import.exportMaxGiB}} GiB. Una libreria più grande viene creata e poi rifiutata, quindi esportala per periodo e unisci i pezzi da solo. Il telefono fa un'esportazione alla volta per ogni dispositivo collegato, e rifiuta quando il suo spazio è quasi pieno.

Dove il browser può salvare direttamente su disco, l'archivio ci arriva in streaming. In altri viene tenuto prima in memoria, e una libreria grande potrebbe non starci.
