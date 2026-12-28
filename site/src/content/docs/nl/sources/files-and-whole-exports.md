---
title: Bestanden en complete exports
description: Activiteitenbestanden, mappen, archieven en een export van een heel account in Veloq binnenhalen, en wat wordt overgeslagen.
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

Bestanden zijn de ene bron waarvoor geen account nodig is. Je brengt binnen wat je al hebt, en Veloq leest het in de bibliotheek op de telefoon.

## Wat het leest

**{{label importCollection.chooseFiles}}** neemt FIT-, GPX- en TCX-bestanden aan, elk ook gezipt met gzip, en archieven ervan, in één keuze. **{{label importCollection.chooseFolder}}** neemt een hele map. Bestanden die al in de bibliotheek staan worden overgeslagen, dus dezelfde map nog eens kiezen voegt alleen toe wat nieuw is.

{{walk settings-import}}

Het scherm staat onder Instellingen, in de groep **{{label settings.groupKeeps}}**, en opent als **{{label importCollection.title}}**. Een bestand dat vanuit een andere app met Veloq wordt gedeeld, of erin wordt geopend, gaat op dezelfde manier. Bestanden die van een Garmin-horloge aan een kabel zijn gekopieerd, gaan ook op dezelfde manier: zie [Een Garmin-horloge aan een kabel](../garmin-watch-cable/).

## Een export van een heel account

Een export van een accountdienst bevat je activiteiten, en soms je dagelijkse welzijn, in één bestand. Vraag hem aan bij de dienst, op de privacy- of gegevenspagina. Hij komt als e-mail met een zip: sla de zip op de telefoon op en kies hem dan hier. Er kunnen meerdere zips tegelijk worden gekozen. **{{label importCollection.guideTitle}}**, op hetzelfde scherm, heeft een rij per dienst, **{{label importCollection.guideActivitiesTitle}}** en **{{label importCollection.guideDeviceTitle}}**, die zegt waar je hem aanvraagt.

Voordat er iets wordt opgeslagen toont het scherm wat het vond: hoeveel activiteiten nieuw zijn, hoeveel overeenkomen met een die je al hebt en alleen aanvullen wat eraan ontbreekt, en welke het niet kon lezen.

## Wat het niet doet

Bestanden brengen activiteiten, en welzijn waar de export dat bevat. Ze brengen geen agenda, geen fitnesscijfers en geen meldingen, want na de import voedt niets de bibliotheek meer. Hoe elke bron rangschikt als er twee hetzelfde cijfer geven staat in [welk cijfer wint](../advanced/which-figure-wins/), en hoe bestanden worden gelezen staat in [bestanden die Veloq leest en schrijft](../../data/advanced/file-formats/).
