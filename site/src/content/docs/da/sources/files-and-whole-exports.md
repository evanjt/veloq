---
title: Filer og hele eksporter
description: Hent aktivitetsfiler, mapper, arkiver og en hel kontoeksport ind i Veloq, og hvad der springes over.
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

Filer er den ene kilde, der ikke kræver en konto. Du henter ind, hvad du allerede har, og Veloq læser det ind i biblioteket på telefonen.

## Hvad den læser

**{{label importCollection.chooseFiles}}** tager FIT-, GPX- og TCX-filer, også gzippede, og arkiver med dem, i ét valg. **{{label importCollection.chooseFolder}}** tager en hel mappe. Filer, der allerede er i biblioteket, springes over, så hvis du vælger den samme mappe igen, kommer der kun det nye med.

{{walk settings-import}}

Skærmen ligger under Indstillinger, i gruppen **{{label settings.groupKeeps}}**, og åbner som **{{label importCollection.title}}**. En fil, der er delt med Veloq fra en anden app eller åbnet i den, går samme vej. Filer, der er kopieret fra et Garmin-ur på et kabel, går også samme vej: se [Et Garmin-ur på et kabel](../garmin-watch-cable/).

## En hel kontoeksport

En eksport fra en kontotjeneste indeholder dine aktiviteter og nogle gange din daglige wellness i én fil. Bed tjenesten om den fra dens side om privatliv eller data. Den kommer som en mail med en zip: gem zip-filen på telefonen, og vælg den så her. Du kan vælge flere zip-filer på én gang. **{{label importCollection.guideTitle}}** på samme skærm har en række for hver tjeneste, **{{label importCollection.guideActivitiesTitle}}** og **{{label importCollection.guideDeviceTitle}}**, der siger, hvor du beder om den.

Før noget bliver gemt, viser skærmen, hvad den har fundet: hvor mange aktiviteter der er nye, hvor mange der matcher en, du allerede har, og kun udfylder det, den mangler, og eventuelle, den ikke kunne læse.

## Hvad den ikke gør

Filer giver aktiviteter, og wellness hvor eksporten har det. De giver ingen kalender, ingen fitnesstal og ingen advarsler, for der kommer ikke mere ind i biblioteket efter importen. Hvordan kilderne rangeres, når to giver det samme tal, står i [hvilket tal vinder](../advanced/which-figure-wins/), og hvordan filer læses, står i [filer, Veloq læser og skriver](../../data/advanced/file-formats/).
