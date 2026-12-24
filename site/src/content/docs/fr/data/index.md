---
title: Tes données
description: Où vit ta bibliothèque, ce que contient une sauvegarde, et les fichiers que Veloq lit et écrit.
sidebar:
  order: 5
translatedFrom: dd9d5b4d7558ab1b7b8ce6ff3e61ffec9e4b32f0
claims:
  - says: The library is one SQLite file, routes.db, in the app's own storage, and no Veloq server holds training data.
    proof: src/shared/native/engine.ts
---

Ta bibliothèque est un fichier sur ton téléphone. Les sauvegardes, les exports et les imports en déplacent des copies, et chaque copie t'appartient et tu peux l'ouvrir. Ce thème est le détail qui se trouve dessous : comment une sauvegarde est scellée, ce que l'app demande au téléphone, et la structure de chaque fichier qu'elle crée.

## Le détail

- [Tâches d'arrière-plan](background-jobs/)
- [Comment les sauvegardes sont scellées](advanced/how-backups-are-sealed/)
- [Les fichiers que Veloq lit et écrit](advanced/file-formats/)
- [L'écran Réglages, ligne par ligne](advanced/settings-reference/)
- [Autorisations](advanced/permissions/)
- [Fonctions expérimentales](advanced/experimental-features/)
