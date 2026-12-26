---
title: Dine data
description: Hvor dit bibliotek ligger, hvad en backup rummer, og de filer Veloq læser og skriver.
sidebar:
  order: 5
translatedFrom: dd9d5b4d7558ab1b7b8ce6ff3e61ffec9e4b32f0
claims:
  - says: The library is one SQLite file, routes.db, in the app's own storage, and no Veloq server holds training data.
    proof: src/shared/native/engine.ts
---

Dit bibliotek er en fil på din telefon. Backups, eksporter og importer flytter kopier af det, og hver kopi er din at åbne. Dette emne er detaljerne under det: hvordan en backup forsegles, hvad appen beder telefonen om, og opbygningen af hver fil, den laver.

## Detaljerne

- [Baggrundsjob](background-jobs/)
- [Sådan forsegles backups](advanced/how-backups-are-sealed/)
- [Filer Veloq læser og skriver](advanced/file-formats/)
- [Skærmen Indstillinger, række for række](advanced/settings-reference/)
- [Tilladelser](advanced/permissions/)
- [Eksperimentelle funktioner](advanced/experimental-features/)
