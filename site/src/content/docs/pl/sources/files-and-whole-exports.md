---
title: "Pliki i całe eksporty"
description: "Wprowadzanie plików aktywności, folderów, archiwów i eksportu całego konta do Veloq oraz co jest pomijane."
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

Pliki to jedyne źródło, które nie potrzebuje konta. Wprowadzasz to, co już masz, a Veloq wczytuje to do biblioteki na telefonie.

## Co czyta

**{{label importCollection.chooseFiles}}** przyjmuje pliki FIT, GPX i TCX, każdy także spakowany gzipem, oraz ich archiwa, w jednym wyborze. **{{label importCollection.chooseFolder}}** przyjmuje cały folder. Pliki, które już są w bibliotece, są pomijane, więc ponowny wybór tego samego folderu dodaje tylko to, co nowe.

{{walk settings-import}}

Ekran jest w Ustawieniach, w grupie **{{label settings.groupKeeps}}**, i otwiera się jako **{{label importCollection.title}}**. Plik udostępniony Veloq z innej aplikacji albo w nim otwarty idzie tą samą drogą. Pliki skopiowane z zegarka Garmin na kablu idą tą samą drogą: zobacz [Zegarek Garmin na kablu](../garmin-watch-cable/).

## Eksport całego konta

Eksport z usługi kont zawiera twoje aktywności, a czasem twoje dzienne samopoczucie, w jednym pliku. Poproś usługę o niego, ze strony prywatności albo danych. Przychodzi jako e-mail z plikiem zip: zapisz zip na telefonie, potem wybierz go tutaj. Można wybrać kilka zipów naraz. **{{label importCollection.guideTitle}}**, na tym samym ekranie, ma wiersz dla każdej usługi, **{{label importCollection.guideActivitiesTitle}}** i **{{label importCollection.guideDeviceTitle}}**, który mówi, gdzie o niego poprosić.

Zanim cokolwiek zostanie zapisane, ekran pokazuje, co znalazł: ile aktywności jest nowych, ile pasuje do tych, które masz, i tylko uzupełnia to, czego im brakuje, oraz te, których nie dało się odczytać.

## Czego nie robi

Pliki przynoszą aktywności, a tam, gdzie eksport je zawiera, samopoczucie. Nie przynoszą kalendarza, liczb kondycji ani alertów, bo po imporcie nic nie zasila biblioteki. Jak każde źródło jest rankingowane, gdy dwa podają tę samą liczbę, jest w [która liczba wygrywa](../advanced/which-figure-wins/), a jak czytane są pliki, w [pliki, które Veloq czyta i zapisuje](../../data/advanced/file-formats/).
