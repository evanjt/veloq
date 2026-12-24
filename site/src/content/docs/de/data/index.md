---
title: Deine Daten
description: Wo deine Bibliothek liegt, was ein Backup enthält und welche Dateien Veloq liest und schreibt.
sidebar:
  order: 5
translatedFrom: dd9d5b4d7558ab1b7b8ce6ff3e61ffec9e4b32f0
claims:
  - says: The library is one SQLite file, routes.db, in the app's own storage, and no Veloq server holds training data.
    proof: src/shared/native/engine.ts
---

Deine Bibliothek ist eine Datei auf deinem Telefon. Backups, Exporte und Importe bewegen Kopien davon, und jede Kopie kannst du selbst öffnen. In diesem Thema geht es um die Details dahinter: wie ein Backup versiegelt wird, was die App vom Telefon verlangt und wie jede Datei aufgebaut ist, die sie anlegt.

## Die Details

- [Hintergrundaufgaben](background-jobs/)
- [Wie Backups versiegelt werden](advanced/how-backups-are-sealed/)
- [Dateien, die Veloq liest und schreibt](advanced/file-formats/)
- [Der Einstellungsbildschirm, Zeile für Zeile](advanced/settings-reference/)
- [Berechtigungen](advanced/permissions/)
- [Experimentelle Funktionen](advanced/experimental-features/)
