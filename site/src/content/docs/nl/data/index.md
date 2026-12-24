---
title: Je gegevens
description: Waar je bibliotheek woont, wat een back-up bevat en de bestanden die Veloq leest en schrijft.
sidebar:
  order: 5
translatedFrom: dd9d5b4d7558ab1b7b8ce6ff3e61ffec9e4b32f0
claims:
  - says: The library is one SQLite file, routes.db, in the app's own storage, and no Veloq server holds training data.
    proof: src/shared/native/engine.ts
---

Je bibliotheek is een bestand op je telefoon. Back-ups, exports en imports verplaatsen kopieën ervan, en elke kopie is van jou om te openen. Dit onderwerp is het detail daaronder: hoe een back-up wordt verzegeld, wat de app van de telefoon vraagt en de opbouw van elk bestand dat hij maakt.

## De details

- [Achtergrondtaken](background-jobs/)
- [Hoe back-ups worden verzegeld](advanced/how-backups-are-sealed/)
- [Bestanden die Veloq leest en schrijft](advanced/file-formats/)
- [Het scherm Instellingen, rij voor rij](advanced/settings-reference/)
- [Rechten](advanced/permissions/)
- [Experimentele functies](advanced/experimental-features/)
