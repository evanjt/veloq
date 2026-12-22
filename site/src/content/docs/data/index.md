---
title: Your data
description: Where your library lives, what a backup holds, and the files Veloq reads and writes.
sidebar:
  order: 5
claims:
  - says: The library is one SQLite file, routes.db, in the app's own storage, and no Veloq server holds training data.
    proof: src/shared/native/engine.ts
---

Your library is a file on your phone. Backups, exports and imports move copies of it, and every copy is yours to open. This topic is the detail under that: how a backup is sealed, what the app asks of the phone, and the layout of every file it makes.

## The detail

- [Background jobs](background-jobs/)
- [How backups are sealed](advanced/how-backups-are-sealed/)
- [Files Veloq reads and writes](advanced/file-formats/)
- [The Settings screen, row by row](advanced/settings-reference/)
- [Permissions](advanced/permissions/)
- [Experimental features](advanced/experimental-features/)
