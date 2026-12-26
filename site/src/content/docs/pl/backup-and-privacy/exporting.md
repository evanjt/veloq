---
title: "Eksport danych"
description: "Wyjęcie biblioteki jako jednego pliku, zaszyfrowanego albo otwartego, i co zawiera każdy."
sidebar:
  order: 5
translatedFrom: 0642d804b6543b8aa953c75b430147963448a07c
claims:
  - says: Export saves everything as a .zip, either encrypted or decrypted.
    proof: src/features/settings/components/ExportFormSheet.tsx
  - says: An encrypted export opens in Veloq on another phone, or on a computer with the recovery key.
    proof: src/i18n/locales/en-GB.json#exportEncryptedDetail
  - says: A decrypted export holds activities as open FIT files and the record as readable JSON, untrimmed, with the home location.
    proof: src/i18n/locales/en-GB.json#decryptedWarning
  - says: The export sheet opens whether or not the recovery key is saved. Until the key is saved it offers the decrypted export only, and the encrypted one appears once it is.
    proof: src/features/settings/components/ExportFormSheet.tsx#ExportFormSheet
  - says: A decrypted export asks the phone's lock before it is written.
    proof: src/features/settings/lib/backup/backup.ts#exportRecordBackup
---

Eksport to cała twoja biblioteka w jednym pliku .zip, zrobionym teraz, przez ciebie, żeby zachować albo przenieść.

Otwórz **{{label backup.sectionExport}}** w **{{label backup.title}}**.

{{walk backup-export}}

Stuknij **{{label backup.exportBackup}}** i wybierz postać. Arkusz otwiera się niezależnie od tego, czy zapisałeś klucz odzyskiwania. Dopóki go nie zapiszesz, oferowana jest tylko postać odszyfrowana, a przed jej zapisaniem pytany jest zamek twojego telefonu. Postać zaszyfrowana pojawia się, gdy zapiszesz klucz.

## Zaszyfrowany

**{{label backup.exportEncrypted}}** to postać zalecana. Otwiera się w Veloq na innym telefonie albo na komputerze z twoim kluczem odzyskiwania. Ktoś, kto znajdzie plik, nie może go odczytać.

## Odszyfrowany

**{{label backup.exportDecrypted}}** jest otwarty i niechroniony. Aktywności to zwykłe pliki FIT, a zapis to czytelny JSON. Veloq ostrzega, bo plik zawiera twoją lokalizację domu i nieprzycięte ślady, a każdy, kto go ma, może czytać twój trening. Wybierz go, gdy inny program musi odczytać plik, i trzymaj go prywatnie.

Strona **{{label backup.exportOpenGuide}}** jest na stronie: [otwórz eksport na komputerze](/open-export/).

## Który z nich to kopia zapasowa

Eksport to nie harmonogram. To kopia, którą zrobiłeś jednego dnia. Kopię, która sama się aktualizuje, daje [automatyczna kopia zapasowa](../in-five-minutes/).

## Jedna rzecz o domu

Eksport to pełna kopia. Nie skraca śladów. [Pomijanie domu](../leaving-home-out/) mówi, które eksporty to robią.
