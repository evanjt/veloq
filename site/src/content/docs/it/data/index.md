---
title: I tuoi dati
description: Dove vive la tua libreria, cosa contiene un back-up e i file che Veloq legge e scrive.
sidebar:
  order: 5
translatedFrom: dd9d5b4d7558ab1b7b8ce6ff3e61ffec9e4b32f0
claims:
  - says: The library is one SQLite file, routes.db, in the app's own storage, and no Veloq server holds training data.
    proof: src/shared/native/engine.ts
---

La tua libreria è un file sul tuo telefono. Back-up, esportazioni e importazioni ne spostano delle copie, e ogni copia è tua e la puoi aprire. Questo argomento è il dettaglio sotto a tutto: come si sigilla un back-up, cosa chiede l'app al telefono e la struttura di ogni file che crea.

## Il dettaglio

- [Lavori in background](background-jobs/)
- [Come si sigillano i back-up](advanced/how-backups-are-sealed/)
- [File che Veloq legge e scrive](advanced/file-formats/)
- [La schermata Impostazioni, riga per riga](advanced/settings-reference/)
- [Permessi](advanced/permissions/)
- [Funzioni sperimentali](advanced/experimental-features/)
