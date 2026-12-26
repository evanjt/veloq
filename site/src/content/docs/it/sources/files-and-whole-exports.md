---
title: File ed esportazioni complete
description: Portare in Veloq file di attività, cartelle, archivi e l'esportazione di un intero account, e cosa viene saltato.
sidebar:
  order: 1
translatedFrom: bd8c41e58a4c2d6de0b6651888e277802147039d
claims:
  - says: Import takes FIT, GPX and TCX files, each also gzipped, and skips files already in the library.
    proof: modules/veloqrs/rust/veloq-import/src/walk.rs
  - says: One pick takes files and archives together, and the picker, a file shared into the app, and Connect all offer what the import reads from the same table.
    proof: src/shared/native/readable.ts
  - says: The import screen is reached from Settings, under the group that keeps your data, and says files already in the library are skipped.
    proof: src/features/settings/components/ImportCollection.tsx
  - says: The screen has a guide to getting a whole history, from an account export that holds activities and any wellness days in one file, which arrives as a zip to save on the phone and choose.
    proof: src/i18n/locales/en-GB.json#guideZip
  - says: Several zips can be chosen at once.
    proof: src/i18n/locales/en-GB.json#guideZip
  - says: A library of imported files has no account, no credential and no connector.
    proof: src/shared/app/source/index.ts#files
---

I file sono l'unica fonte che non richiede un account. Porti quello che hai già, e Veloq lo legge nella libreria sul telefono.

## Cosa legge

**{{label importCollection.chooseFiles}}** accetta file FIT, GPX e TCX, anche compressi con gzip, e archivi di questi, in un'unica scelta. **{{label importCollection.chooseFolder}}** accetta un'intera cartella. I file già presenti nella libreria vengono saltati, quindi scegliere di nuovo la stessa cartella aggiunge solo ciò che è nuovo.

{{walk settings-import}}

La schermata sta in Settings, nel gruppo **{{label settings.groupKeeps}}**, e si apre come **{{label importCollection.title}}**. Un file condiviso con Veloq da un'altra app, o aperto con Veloq, segue la stessa strada. Anche i file copiati da un orologio Garmin con il cavo seguono la stessa strada: vedi [Un orologio Garmin con il cavo](../garmin-watch-cable/).

## L'esportazione di un intero account

L'esportazione di un servizio con account contiene le tue attività, e a volte il tuo benessere giornaliero, in un unico file. Chiedila al servizio, dalla sua pagina su privacy o dati. Arriva in una email con uno zip: salva lo zip sul telefono, poi sceglilo qui. Si possono scegliere più zip insieme. **{{label importCollection.guideTitle}}**, nella stessa schermata, spiega come chiederli per ogni tipo.

Prima che venga salvato qualcosa, la schermata mostra cosa ha trovato: quante attività sono nuove, quante corrispondono a una che hai già e ne completano solo ciò che manca, e quali non ha potuto leggere.

## Cosa non fa

I file portano attività, e benessere dove l'esportazione lo contiene. Non portano calendario, cifre di fitness né avvisi, perché dopo l'importazione nulla alimenta più la libreria. Come si classificano le fonti quando due danno la stessa cifra sta in [quale cifra vince](../advanced/which-figure-wins/), e come vengono letti i file sta in [file che Veloq legge e scrive](../../data/advanced/file-formats/).
