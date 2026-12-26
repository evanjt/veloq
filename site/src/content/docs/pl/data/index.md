---
title: "Twoje dane"
description: "Gdzie mieszka twoja biblioteka, co zawiera kopia zapasowa i jakie pliki Veloq czyta i zapisuje."
sidebar:
  order: 5
translatedFrom: dd9d5b4d7558ab1b7b8ce6ff3e61ffec9e4b32f0
claims:
  - says: The library is one SQLite file, routes.db, in the app's own storage, and no Veloq server holds training data.
    proof: src/shared/native/engine.ts
---

Twoja biblioteka to plik na telefonie. Kopie zapasowe, eksporty i importy przenoszą jej kopie, a każdą kopię możesz otworzyć. Ten temat to szczegóły pod tym: jak pieczętuje się kopię, o co aplikacja prosi telefon i jak wygląda każdy plik, który tworzy.

## Szczegóły

- [Zadania w tle](background-jobs/)
- [Jak pieczętuje się kopie zapasowe](advanced/how-backups-are-sealed/)
- [Pliki, które Veloq czyta i zapisuje](advanced/file-formats/)
- [Ekran Ustawień, wiersz po wierszu](advanced/settings-reference/)
- [Uprawnienia](advanced/permissions/)
- [Funkcje eksperymentalne](advanced/experimental-features/)
