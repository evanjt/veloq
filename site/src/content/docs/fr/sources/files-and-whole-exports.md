---
title: Fichiers et exports complets
description: Importer des fichiers d'activités, des dossiers, des archives et l'export complet d'un compte dans Veloq, et ce qui est ignoré.
sidebar:
  order: 1
translatedFrom: 5e586a16e1b3ce2e1c975c3f46b2c30e60c43704
claims:
  - says: Import takes FIT, GPX and TCX files, each also gzipped, and skips files already in the library.
    proof: modules/veloqrs/rust/veloq-import/src/walk.rs
  - says: One pick takes files and archives together, and the picker, a file shared into the app, and Connect all offer what the import reads from the same table.
    proof: src/shared/native/readable.ts
  - says: The import screen is reached from Settings, under the group that keeps your data, and says files already in the library are skipped.
    proof: src/features/settings/components/ImportCollection.tsx
  - says: The screen has a guide to getting a whole history, with a row per service, from an account export that holds activities and any wellness days in one file, which arrives as a zip to save on the phone and choose.
    proof: src/i18n/locales/en-GB.json#guideZip
  - says: Several zips can be chosen at once.
    proof: src/i18n/locales/en-GB.json#guideZip
  - says: A library of imported files has no account, no credential and no connector.
    proof: src/shared/app/source/index.ts#files
---

Les fichiers sont la seule source qui ne demande aucun compte. Tu apportes ce que tu as déjà, et Veloq le lit dans la bibliothèque sur le téléphone.

## Ce qu'il lit

**{{label importCollection.chooseFiles}}** accepte les fichiers FIT, GPX et TCX, chacun aussi compressé en gzip, et leurs archives, en une seule sélection. **{{label importCollection.chooseFolder}}** accepte un dossier entier. Les fichiers déjà dans la bibliothèque sont ignorés, donc choisir de nouveau le même dossier n'ajoute que ce qui est nouveau.

{{walk settings-import}}

L'écran se trouve dans les Réglages, dans le groupe **{{label settings.groupKeeps}}**, et s'ouvre sous le nom **{{label importCollection.title}}**. Un fichier partagé avec Veloq depuis une autre app, ou ouvert dedans, suit le même chemin. Les fichiers copiés depuis une montre Garmin sur un câble suivent aussi le même chemin : voir [Une montre Garmin sur un câble](../garmin-watch-cable/).

## L'export complet d'un compte

L'export d'un service de compte contient tes activités, et parfois ton bien-être quotidien, dans un seul fichier. Demande-le au service, depuis sa page de confidentialité ou de données. Il arrive dans un e-mail avec un zip : enregistre le zip sur le téléphone, puis choisis-le ici. Tu peux choisir plusieurs zips à la fois. **{{label importCollection.guideTitle}}**, sur le même écran, a une ligne par service, **{{label importCollection.guideActivitiesTitle}}** et **{{label importCollection.guideDeviceTitle}}**, qui dit où le demander.

Avant que quoi que ce soit soit stocké, l'écran montre ce qu'il a trouvé : combien d'activités sont nouvelles, combien correspondent à une que tu as déjà et ne comblent que ce qui lui manque, et celles qu'il n'a pas pu lire.

## Ce qu'il ne fait pas

Les fichiers apportent les activités, et le bien-être là où l'export en contient. Ils n'apportent ni calendrier, ni chiffres de forme, ni alertes, puisque rien n'alimente la bibliothèque après l'import. La façon dont chaque source est classée quand deux donnent la même valeur est dans [quelle valeur l'emporte](../advanced/which-figure-wins/), et la façon dont les fichiers sont lus est dans [les fichiers que Veloq lit et écrit](../../data/advanced/file-formats/).
