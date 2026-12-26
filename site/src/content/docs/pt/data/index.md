---
title: Seus dados
description: Onde a sua biblioteca mora, o que um backup contém e os arquivos que o Veloq lê e grava.
sidebar:
  order: 5
translatedFrom: dd9d5b4d7558ab1b7b8ce6ff3e61ffec9e4b32f0
claims:
  - says: The library is one SQLite file, routes.db, in the app's own storage, and no Veloq server holds training data.
    proof: src/shared/native/engine.ts
---

Sua biblioteca é um arquivo no seu celular. Backups, exportações e importações movem cópias dela, e cada cópia é sua para abrir. Este tópico traz os detalhes: como um backup é selado, o que o app pede ao celular e o formato de cada arquivo que ele cria.

## Os detalhes

- [Tarefas em segundo plano](background-jobs/)
- [Como os backups são selados](advanced/how-backups-are-sealed/)
- [Arquivos que o Veloq lê e grava](advanced/file-formats/)
- [A tela de Ajustes, linha por linha](advanced/settings-reference/)
- [Permissões](advanced/permissions/)
- [Recursos experimentais](advanced/experimental-features/)
