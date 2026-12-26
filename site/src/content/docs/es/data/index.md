---
title: Tus datos
description: Dónde vive tu biblioteca, qué contiene una copia de seguridad y los archivos que Veloq lee y escribe.
sidebar:
  order: 5
translatedFrom: dd9d5b4d7558ab1b7b8ce6ff3e61ffec9e4b32f0
claims:
  - says: The library is one SQLite file, routes.db, in the app's own storage, and no Veloq server holds training data.
    proof: src/shared/native/engine.ts
---

Tu biblioteca es un archivo en tu móvil. Las copias de seguridad, las exportaciones y las importaciones mueven copias de ella, y cada copia es tuya para abrirla. Este tema es el detalle de fondo: cómo se sella una copia, qué le pide la app al móvil y la estructura de cada archivo que crea.

## El detalle

- [Tareas en segundo plano](background-jobs/)
- [Cómo se sellan las copias de seguridad](advanced/how-backups-are-sealed/)
- [Archivos que Veloq lee y escribe](advanced/file-formats/)
- [La pantalla de Ajustes, fila por fila](advanced/settings-reference/)
- [Permisos](advanced/permissions/)
- [Funciones experimentales](advanced/experimental-features/)
