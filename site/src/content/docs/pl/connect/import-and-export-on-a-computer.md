---
title: "Import i eksport na komputerze"
description: "Upuść na stronę folder starych aktywności albo wyjmij całą bibliotekę, a telefon wykona pracę, ty zaś potwierdzisz."
sidebar:
  order: 4
translatedFrom: 862b802f6f46dc1721a68d8ff9ede853f85f5cda
claims:
  - says: Importing needs the import right, and a browser linked without it says so and does nothing on a drop.
    proof: src/i18n/locales/en-GB.json#noRightTitle
  - says: The page reads FIT, GPX and TCX files, folders of them, and every archive and compressed file the phone's import opens, and sends an export's CSV and JSON index files with the activities in its folder.
    proof: web/connect/importFiles.ts
  - says: A whole-library export dropped on the page is restored as one, as it is when picked on the phone.
    proof: modules/veloqrs/rust/veloqrs/src/remote/import.rs#commit
  - says: The phone scans what was sent and shows a preview, and nothing is stored until the athlete confirms.
    proof: src/i18n/locales/en-GB.json#beforeStartBody
  - says: A transfer that breaks resumes where it stopped.
    proof: web/connect/upload.ts
  - says: A half-sent import is dropped after a day, and the phone keeps room free for itself.
    proof: modules/veloqrs/rust/veloqrs/src/remote/import.rs#STALE_AFTER
  - says: An archive over the size cap is built and then refused, so a big library is exported in parts.
    proof: modules/veloqrs/rust/veloqrs/src/remote/import.rs#MAX_BYTES
  - says: A sealed Veloq backup is not imported here; it is opened on the phone.
    proof: src/i18n/locales/en-GB.json#sealed
  - says: The open archive is not trimmed near home, and GPX and FIT files are trimmed as set on the phone.
    proof: web/connect/exportArchive.ts
  - says: The phone builds one export at a time for each device.
    proof: modules/veloqrs/rust/veloqrs/src/remote/export.rs
---

Strona potrafi wkładać pliki do twojej biblioteki i ją wyjmować. Telefon zapisuje i przechowuje. Strona to miejsce, w którym wybierasz i patrzysz.

Przez cały czas jednego i drugiego trzymaj Veloq otwarty i na wierzchu na telefonie. Transfer to zapis, a telefon odmawia zapisów, gdy jest zablokowany albo w tle.

## Import

Otwórz **Biblioteka**, potem **Import**, albo upuść pliki gdziekolwiek na stronie.

{{walk connect-import}}

Strona przyjmuje pliki FIT, GPX i TCX, ich foldery oraz te same archiwa i skompresowane pliki, które otwiera telefon (ZIP, 7z, TAR, gzip, bzip2, xz i Zstandard), w tym eksport z innej usługi. Folder jest przeszukiwany pod kątem plików aktywności, a listy CSV i JSON, które eksport trzyma obok swoich aktywności, idą razem z nimi, więc każda aktywność zachowuje nazwę, którą nadał jej eksport. Eksport biblioteki Veloq jest przywracany w całości, co zastępuje ustawienia i nazwy na telefonie, więc połączenie potrzebuje prawa edycji oprócz prawa importu, a przywrócenie jest wymienione jako jedna zmiana pod komputerem.

1. Upuść pliki. Ustawiają się w kolejce i nic jeszcze nie jest wysyłane.
2. Naciśnij **Start**. Strona sprawdza, które pliki telefon już ma, i wysyła tylko resztę.
3. Telefon skanuje je i pokazuje, co znalazł: nowe aktywności, takie, które uzupełniają aktywność, którą masz, takie, które już są, pliki bez aktywności i pliki, których nie dało się odczytać. Plik, który upuszczenie zawiera dwa razy, jest liczony raz, a jego druga kopia jest liczona jako kopia, nigdy jako już istniejąca.
4. Przeczytaj podgląd. Naciśnij **Importuj**, żeby je zapisać, albo wyjdź, a nic nie zostanie zapisane.
5. Wynik wylicza każdy plik jako zapisany, zapisany obok możliwego duplikatu, plik bez aktywności albo nieudany z powodem od telefonu. Pliki monitorowania i snu z zegarka nie mają w sobie aktywności, więc nigdy nie są liczone jako awarie. **Otwórz dodane aktywności** zabiera cię do nich.

Jeśli połączenie spadnie w połowie, wznawia się od miejsca, w którym stanęło. Import zostawiony w pół drogi wysłany jest porzucany po dniu.

### Gdy strona mówi, że nie może importować

Przeglądarka połączona bez prawa importu mówi **{{label connectPage.import.noRightTitle}}**, a upuszczenie nic nie robi.

{{walk connect-import-no-right}}

Prawa są nadawane na telefonie, gdy przeglądarka się łączy, więc połącz ją ponownie i zezwól na importy. Zobacz [łączenie komputera](../linking-a-computer/).

### Co tu nie wchodzi

Zapieczętowana kopia zapasowa Veloq przywraca całą bibliotekę, więc otwiera się ją na telefonie w Kopia zapasowa i przywracanie, nigdy tutaj. Sesja siłowa wchodzi osobno, jako zapisany trening albo zakończona sesja.

## Eksport

Otwórz **Biblioteka**, potem **Eksport**.

{{walk connect-export}}

Wybierz postać:

| Postać | Co zawiera |
|---|---|
| **{{label connectPage.export.encrypted}}** | Te same zapieczętowane obiekty co kopia zapasowa. Do otwarcia potrzebuje twojego klucza odzyskiwania. |
| **{{label connectPage.export.decrypted}}** | `library.json`, `record.json`, tabele i folder dla każdej aktywności z jej danymi, plikiem FIT i oryginałem. |
| **{{label connectPage.export.gpx}}** | Jeden plik GPX dla każdej aktywności, która ma ślad. |
| **{{label connectPage.export.fit}}** | Jeden plik FIT dla każdej aktywności, która ma próbki danych. |
| **{{label connectPage.export.table}}** | Jeden wiersz na aktywność, jako CSV. |

Wybierz okres i sporty albo przyjdź z zaznaczenia w Aktywnościach, żeby wyeksportować tylko je. Strona pokazuje szacowany rozmiar. Naciśnij **{{label connectPage.export.build}}** i wybierz, gdzie zapisać.

Pliki GPX i FIT pomijają część każdego śladu w pobliżu domu, tak jak ustawiono na telefonie. Otwarte archiwum tego nie robi: zawiera twoje ślady nieprzycięte i lokalizację domu, więc trzymaj ten plik prywatnie. [Temat kopii zapasowej](../../backup-and-privacy/leaving-home-out/) mówi, jak ustawić promień.

### Limity warte znania

Eksport ma najwyżej {{fact import.exportMaxGiB}} GiB. Większa biblioteka jest zbudowana, a potem odrzucona, więc eksportuj ją okresami i połącz części samodzielnie. Telefon robi jeden eksport naraz dla każdego połączonego urządzenia i odmawia, gdy jego własna pamięć jest prawie pełna.

Tam, gdzie przeglądarka może zapisać prosto na dysk, archiwum jest tam strumieniowane. W innych jest najpierw trzymane w pamięci, w której duża biblioteka może się nie zmieścić.
