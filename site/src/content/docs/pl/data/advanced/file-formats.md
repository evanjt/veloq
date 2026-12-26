---
title: "Pliki, które Veloq czyta i zapisuje"
description: "Układ eksportu biblioteki, jak Veloq odróżnia jedno archiwum od drugiego, co zawiera eksport GPX lub FIT i jakie pliki kopii przyjmuje przywracanie."
sidebar:
  order: 2
translatedFrom: ba6856ba2214bb69ed896aba5467a3c789cb74c9
claims:
  - says: A library export comes in two forms, open files that any unzip tool reads and sealed objects that need the recovery key.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/library/export.rs#LibraryExportForm
  - says: An archive is told apart by its listing and never by its name, with library.json meaning decrypted and a .sealed entry meaning encrypted.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/archive_import.rs#ArchiveForm
  - says: An activity is stored under the key it was packed with, so importing an archive again stores nothing.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/seal/ride_bytes.rs#store_packed_ride
  - says: A decrypted export lists its entries as library.json, record.json, tables, and a folder for each activity with streams.bin, a rebuilt FIT file and the kept originals.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/library/export.rs#SEALED_RECORD_ENTRY
  - says: The identity and device tables are left out of an export, so the link's private key is never in the file.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/library/export.rs#LIBRARY_EXPORT_FORMAT
  - says: A single GPX file is GPX 1.1 with latitude and longitude to six places, and the start time only in the metadata.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/export.rs#generate_gpx
  - says: A single FIT file is the original with only the messages that describe the activity, and the serial number and sensor numbers blanked, unless the home trim cut the track, and then it is rebuilt from what is stored.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/export.rs#kept_fit_original_with_source
  - says: The export sheet's FIT line says whether the file is the kept original or one rebuilt from stored rows, and a kept original holds no edits made in Veloq.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/export.rs#fit_source_of
  - says: A FIT course made from a route or a section holds a Start and a Finish point.
    proof: modules/veloqrs/rust/veloqrs/src/fit/course.rs
  - says: The bulk forms the engine can write are encrypted, decrypted, a zip of GPX files, a zip of FIT files and one table of activities.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/library/export.rs#LibraryExportForm
  - says: The app restores .sealed, .zip, .veloq and .veloqdb files, told apart by their first bytes.
    proof: src/features/settings/lib/backup/backupFileKind.ts#SIGNATURES
---

Ta strona to opis techniczny. Wylicza, co zawiera każdy plik, który tworzy Veloq, żebyś ty albo skrypt mógł go otworzyć bez aplikacji. Jak szyfrowane są zapieczętowane pliki, jest w [Jak zapieczętowane są kopie zapasowe](../how-backups-are-sealed/).

## Eksport biblioteki

Robisz go w **{{label backup.title}}**, w **{{label backup.sectionExport}}**, przyciskiem **{{label backup.exportBackup}}**. Pyta o jedną z dwóch postaci:

- **{{label backup.exportEncrypted}}**, postać do przechowywania: te same zapieczętowane obiekty, które trzyma miejsce docelowe kopii, w jednym zipie. Otwiera się w Veloq na innym telefonie albo z kluczem odzyskiwania na komputerze.
- **{{label backup.exportDecrypted}}**: otwarte pliki. Każdy, kto ma tego zipa, może czytać twoje treningi.

Aktywności nie są przycinane ustawieniem domu w żadnej z postaci, a `library.json` odszyfrowanego eksportu mówi o tym, gdy to ustawienie jest włączone. Wymieniona jest każda aktywność z biblioteki, także te z Health Connect albo Apple Health, chyba że eksport zawężono datą lub sportem.

### Odszyfrowany

```text
library.json                       the index: format, schema version, options and the activities
record.json                        names, sections and settings, as a record backup writes them
tables/<name>.jsonl                a table of the whole library, one JSON row a line
tables/<name>.bin                  the binary columns of that table
rides/<key>/streams.bin            the activity's stored streams
rides/<key>/activity.fit           a FIT file rebuilt from them, for an activity that has samples
rides/<key>/original.<ext>         the file as it was imported or downloaded: fit, gpx or tcx
rides/<key>/original-<n>.<ext>     further files held for the same activity, numbered from 1
rides/<key>/tables/<name>.jsonl    swim lengths, strength sets and similar
```

Indeks jest ostatnim zapisanym wpisem, więc wymienia to, co archiwum zawiera. Aktywność bez próbek nie ma pliku FIT. Tabele pochodne oraz tabele tożsamości i urządzeń są pomijane, więc klucz prywatny połączonego komputera nigdy nie trafia do pliku. Która tabela idzie dokąd, czyta się z deklaracji tabel samego silnika i nie wymienia tutaj.

### Zaszyfrowany

Jeden zip z wpisami zapisanymi bez kompresji. Zawiera zapieczętowany rekord, po jednym zapieczętowanym pliku na każdy miesiąc aktywności, zapieczętowaną listę miesięcy oraz pliki samopoczucia i aktywności. Nie ma `library.json`, nic w nim nie da się odczytać, a do jego wykonania potrzebny jest klucz odzyskiwania.

### Jak Veloq je odróżnia

Veloq czyta spis zawartości zipa, nigdy jego nazwę:

| Spis zawiera | To jest |
|---|---|
| `library.json` | Odszyfrowany eksport biblioteki |
| Wpis kończący się na `.sealed` | Zaszyfrowany eksport biblioteki |
| Dokładnie jeden wpis, `record.json` | Kopia rekordu |
| Pojedynczy plik zaczynający się od `VQSEALED`, który nie jest zipem | Zapieczętowany rekord |
| Cokolwiek innego | Nagrania, czytane przez import plików |

Aktywność jest zapisywana pod kluczem, z którym ją wyeksportowano, więc dwukrotny import tego samego archiwum za drugim razem nic nie zapisuje. Plik z wierszami, których nikt nie zadeklarował, nic nie zapisuje: odczytywane są tylko tabele, które silnik nazywa.

## Jedna aktywność, trasa lub odcinek

Każda strona ma eksport. Aktywność daje GPX i FIT, trasa lub odcinek daje GPX i kurs FIT. Sesja siłowa daje też JSON i CSV.

- **GPX** to GPX 1.1. Szerokość i długość geograficzna mają sześć miejsc po przecinku, a wysokość jest zapisana tam, gdzie jest znana. Punkty nie niosą własnego czasu. Początek aktywności jest w metadanych pliku, a czas eksportu w jego opisie.
- **FIT** z aktywności to plik oryginalny, gdy Veloq ma taki, który przeszedł sprawdzenie, a przycięcie wokół domu nie przecięło śladu, z usuniętymi komunikatami opisującymi ciebie lub twój zegarek: profil użytkownika, strefy i ustawienia. Numery seryjne i numery czujników są wygaszone. Rekordy, okrążenia, sesje i pola deweloperskie zostają takie, jak zapisano. W przeciwnym razie plik jest odbudowany z zapisanych wierszy. Sam zachowany oryginał, ze wszystkimi komunikatami, jest w odszyfrowanym i zaszyfrowanym eksporcie biblioteki.

Zachowany oryginał nie zawiera zmian, które robisz w Veloq, takich jak nowa nazwa albo inny sport. Wiersz FIT w arkuszu eksportu mówi, jaki plik dostaniesz, zanim go udostępnisz.
- **Kurs FIT** z trasy lub odcinka zawiera linię z punktem Start i punktem Meta.

Na iPhonie plik trafia do arkusza udostępniania. Na Androidzie wybierasz Udostępnij albo Zapisz na urządzeniu.

## Pliki kopii, które przyjmuje przywracanie

| Rozszerzenie | Co to jest | Rozpoznawane po pierwszych bajtach |
|---|---|---|
| `.sealed` | Zapieczętowany rekord, obecna kopia zapasowa | Litery `VQSEALED` |
| `.zip` | Zwykła kopia rekordu z poprzedniego wydania, nadal czytana | Nagłówek zipa |
| `.veloq` | Najstarsza kopia, plik ustawień JSON | Znak `{` |
| `.veloqdb` | Kopia bazy danych, konwertowana przy przywracaniu | Nagłówek SQLite |

Pojedynczy plik przywrócony samodzielnie przynosi nazwy, odcinki i ustawienia. Aktywności pochodzą z plików obok, więc ustaw miejsce docelowe, z którego pochodził, w **{{label backup.sectionDestinations}}**, a potem przywróć go przez **{{label backup.history}}**, żeby je odzyskać.

Plik `.veloqdb` to kopia bazy danych, a jej aktywności nie wchodzą do przywracania. Przy połączonym intervals.icu pobierają się stamtąd ponownie, więc zachowaj plik, dopóki nie wrócą. Bez intervals.icu w ogóle nie są wprowadzane, a przywracanie mówi o tym wprost.

## Pliki zbiorcze przez łącze

Silnik potrafi też zapisać zip z jednym plikiem GPX na aktywność, zip z jednym plikiem FIT na aktywność oraz jeden CSV z wierszem na aktywność. Arkusz eksportu w aplikacji oferuje dwie postacie z góry i żadnej z tych. Zipy GPX i FIT stosują przycięcie wokół domu tak samo jak pojedynczy eksport.
