---
title: "Otwieranie kopii zapasowej na komputerze"
description: "Czytanie zapieczętowanej kopii albo zaszyfrowanego eksportu kluczem odzyskiwania i bez telefonu, poleceniem veloq-unseal."
sidebar:
  order: 2
translatedFrom: 53e54d28e1d5098b1f66897a648e3f6cf76411be
claims:
  - says: veloq-unseal takes a backup folder, an encrypted export zip or one sealed file, and a folder to write to.
    proof: modules/veloqrs/rust/veloq-unseal/src/main.rs#USAGE
  - says: The recovery key is read from the VELOQ_RECOVERY_KEY variable, from a key file, or from a prompt, and never from the command line.
    proof: modules/veloqrs/rust/veloq-unseal/src/main.rs#read_key
  - says: It writes one FIT file for each activity, a record.json, an activity.json where there are recorded strength sessions and a wellness.json where the backup holds wellness rows.
    proof: modules/veloqrs/rust/veloq-unseal/src/carrier.rs#Report
  - says: The record has to sit beside the packs, because the recovery key's wrap is kept in it.
    proof: modules/veloqrs/rust/veloq-unseal/src/carrier.rs#NoRecord
  - says: An activity a pack holds only as the engine's own rows has no FIT file and is named at the end.
    proof: modules/veloqrs/rust/veloq-unseal/src/main.rs#rides_without_fit
  - says: The command exits 0 when nothing went wrong, 1 on a problem and 2 when it was used wrongly or no key was given.
    proof: modules/veloqrs/rust/veloq-unseal/src/main.rs#ExitCode
  - says: Each release lists the SHA-256 digest of every file it attaches in SHA256SUMS.
    proof: .github/workflows/release.yml#SHA256SUMS
---

Żeby przeczytać zapieczętowaną kopię, nie potrzebujesz Veloq ani telefonu. Potrzebujesz plików i klucza odzyskiwania. `veloq-unseal` to małe polecenie, które je otwiera i zapisuje twoje aktywności jako pliki FIT, które czyta większość programów treningowych.

Czyta to, co trzyma miejsce docelowe, więc najpierw przenieś pliki na komputer: folder **Veloq** na serwerze WebDAV, folder, do którego pisało Veloq, albo zaszyfrowany eksport zrobiony w **{{label backup.sectionExport}}**. Kopia w Google Drive leży w ukrytym folderze, który otwiera tylko Veloq, więc w jej przypadku zrób zamiast tego zaszyfrowany eksport. [Jak zapieczętowane są kopie zapasowe](../how-backups-are-sealed/) mówi, czym jest każdy plik.

## Sprawdzenie pobranego pliku

Każde wydanie wylicza w `SHA256SUMS` skrót SHA-256 każdego dołączonego pliku. W folderze, do którego pobierasz, sprawdź posiadane pliki tak:

```text
sha256sum --ignore-missing -c SHA256SUMS
```

Wiersz kończący się na `OK` zgadza się z plikiem, z którym zbudowano wydanie. `FAILED` znaczy, że plik został zmieniony albo uszkodzony po opublikowaniu wydania, więc pobierz go jeszcze raz, zanim otworzysz nim kopię.

## Uruchomienie

```text
veloq-unseal [--key-file FILE] INPUT OUTPUT_DIR
```

`INPUT` to folder kopii, zip zaszyfrowanego eksportu albo jeden zapieczętowany plik, a `OUTPUT_DIR` jest tworzony, jeśli go nie ma. Klucz odzyskiwania jest czytany ze zmiennej `VELOQ_RECOVERY_KEY`, z pliku wskazanego przez `--key-file` albo z zapytania. Nigdy nie jest brany z wiersza poleceń, gdzie zachowałaby go lista procesów i historia powłoki. Spacje, myślniki i wielkość liter w kluczu nie mają znaczenia.

```text
export VELOQ_RECOVERY_KEY='ABCD EFGH IJKL MNOP QRST UVWX YZ'
veloq-unseal ~/Downloads/veloq-export-2026-12-18.sealed.zip ~/veloq-out
```

Powyższy klucz to wypełniacz i niczego nie otwiera.

## Co z tego wychodzi

- Jeden plik na aktywność, taki, jaki trzyma kopia: oryginał, pod własnym rozszerzeniem (`.fit`, `.gpx`, `.tcx` albo `.health.json`). Aktywność bez oryginału dostaje plik FIT odbudowany z zapisanych wierszy. Dalszy plik zachowany obok oryginału wychodzi jako `<activity key>-<n>.<extension>`.
- `record.json`: nazwy odcinków, edycje i ustawienia, odczytane z najnowszego rekordu w folderze. Folder zachowuje każdy rekord, więc narzędzie podaje, który przeczytało i ile starszych pominęło. Rekord pod innym identyfikatorem klucza tego samego klucza odzyskiwania, jak zostawia przywrócenie na nowym telefonie, jest zapisywany we własnym folderze nazwanym tym identyfikatorem.
- `activity.json`, gdy w kopii są nagrane przez ciebie sesje siłowe.
- `wellness.json`, gdy w kopii są wiersze samopoczucia.

Aktywność, którą paczki trzymają tylko jako własne wiersze Veloq, nie ma ani oryginału, ani pliku FIT, więc nic dla niej nie jest zapisywane, a polecenie wylicza takie na końcu. Wszystko, co odrzucono, czego brakuje albo co przeczy liście miesięcy, jest wypisane jako problem, a polecenie kończy się kodem 1.

## Kiedy się zatrzymuje

| Mówi | Znaczy |
|---|---|
| No sealed record was found | Folder ma paczki, ale nie ma rekordu. Rekord niesie owinięcie klucza, więc musi leżeć obok nich |
| The recovery key does not open the sealed record | Klucz jest zły albo należy do innej biblioteki. Kopia zrobiona przed zmianą klucza potrzebuje starego |
| Holds no sealed objects | W wejściu nie ma żadnych zapieczętowanych plików |

Kody wyjścia to 0 dla czystego przebiegu, 1 dla problemu i 2 dla złego użycia albo braku klucza.
