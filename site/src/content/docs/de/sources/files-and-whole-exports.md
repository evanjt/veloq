---
title: Dateien und vollständige Exporte
description: Aktivitätsdateien, Ordner, Archive und einen vollständigen Konto-Export in Veloq holen, und was übersprungen wird.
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

Dateien sind die eine Quelle, die kein Konto braucht. Du bringst ein, was du schon hast, und Veloq liest es in die Bibliothek auf dem Telefon ein.

## Was es liest

**{{label importCollection.chooseFiles}}** nimmt FIT-, GPX- und TCX-Dateien, jeweils auch gezippt (gzip), und Archive davon, in einer Auswahl. **{{label importCollection.chooseFolder}}** nimmt einen ganzen Ordner. Dateien, die schon in der Bibliothek sind, werden übersprungen. Wenn du denselben Ordner noch einmal wählst, kommt also nur dazu, was neu ist.

{{walk settings-import}}

Der Bildschirm liegt in den Einstellungen, in der Gruppe **{{label settings.groupKeeps}}**, und öffnet sich als **{{label importCollection.title}}**. Eine Datei, die aus einer anderen App mit Veloq geteilt oder darin geöffnet wird, nimmt denselben Weg. Auch Dateien, die von einer Garmin-Uhr am Kabel kopiert wurden, nehmen denselben Weg: siehe [Eine Garmin-Uhr am Kabel](../garmin-watch-cable/).

## Ein vollständiger Konto-Export

Ein Export von einem Kontodienst enthält deine Aktivitäten und manchmal deine täglichen Wellness-Werte in einer Datei. Fordere ihn beim Dienst an, auf dessen Datenschutz- oder Datenseite. Er kommt als E-Mail mit einer Zip-Datei: Speichere die Zip-Datei auf dem Telefon und wähle sie dann hier aus. Mehrere Zip-Dateien lassen sich auf einmal wählen. **{{label importCollection.guideTitle}}** auf demselben Bildschirm hat eine Zeile je Dienst, **{{label importCollection.guideActivitiesTitle}}** und **{{label importCollection.guideDeviceTitle}}**, die sagt, wo du ihn anforderst.

Bevor etwas gespeichert wird, zeigt der Bildschirm, was er gefunden hat: wie viele Aktivitäten neu sind, wie viele zu einer vorhandenen passen und nur ergänzen, was dieser fehlt, und welche er nicht lesen konnte.

## Was es nicht tut

Dateien bringen Aktivitäten und, wo der Export sie enthält, Wellness. Sie bringen keinen Kalender, keine Fitness-Werte und keine Benachrichtigungen, da nach dem Import nichts die Bibliothek mehr speist. Wie die Quellen eingestuft werden, wenn zwei denselben Wert liefern, steht unter [welcher Wert gewinnt](../advanced/which-figure-wins/), und wie Dateien gelesen werden, unter [Dateien, die Veloq liest und schreibt](../../data/advanced/file-formats/).
