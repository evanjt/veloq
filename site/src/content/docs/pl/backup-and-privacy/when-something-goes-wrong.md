---
title: "Gdy coś pójdzie nie tak"
description: "Co znaczą komunikaty kopii zapasowej i przywracania i co z każdym zrobić."
sidebar:
  order: 8
translatedFrom: 7b6635bd70463dba5a1b765c50c1e8dc372394dc
claims:
  - says: A failed backup says why on the Backup & restore screen, with the time of the last failed attempt.
    proof: src/features/settings/lib/backup/backupFailure.ts
  - says: A server that did not respond or could not be reached is tried again later.
    proof: src/i18n/locales/en-GB.json#backupFailedServer
  - says: A wrong key does not open a backup, and nothing is changed.
    proof: src/i18n/locales/en-GB.json#recoveryKeyWrong
  - says: A destination that has not answered for three days is named on the Backup & restore screen with the day it last answered.
    proof: src/features/settings/components/BackupStatusLine.tsx
---

Otwórz **{{label backup.title}}**. Awaria pokazuje się przy miejscu docelowym, które zawiodło, z dniem ostatniej próby.

{{walk settings-backup}}

## Kopie są wstrzymane

**{{label backup.pausedForKey}}.** Otwórz [klucz odzyskiwania](../recovery-key/) i zapisz go.

## Miejsce docelowe jest odrzucone

- **Serwer odrzucił twoją nazwę użytkownika lub hasło.** Edytuj miejsce docelowe i przetestuj połączenie ponownie.
- **Serwer nie znalazł folderu kopii.** Adres serwera jest błędny. Sprawdź go.
- **Na serwerze skończyło się miejsce.** Zwolnij trochę albo wybierz inne miejsce docelowe.
- **Google Drive wymaga ponownego zalogowania.** Stuknij **{{label backup.carrierGoogleDriveSignIn}}** przy Google Drive.
- **Veloq nie może już dotrzeć do folderu kopii.** Wybierz folder ponownie.
- **Veloq nie mógł zapisać kopii na tym telefonie.** Telefon jest pełny. Zwolnij trochę pamięci, potem zrób kopię.

## Spróbuje jeszcze raz

**Serwer nie odpowiedział** i **Veloq nie mógł połączyć się z serwerem** to nie twoja wina i nic od ciebie nie wymagają. Veloq spróbuje później. To samo dotyczy kopii, którą zapisał, ale nie mógł odczytać z powrotem, żeby sprawdzić.

Krótka awaria nie jest pokazywana. Jeśli miejsce docelowe nie odpowiadało od trzech dni lub dłużej, ekran Kopia zapasowa i przywracanie nazywa je w osobnej linii z dniem ostatniej odpowiedzi, a awaria pokazuje się przy tym miejscu. Górna linia nazywa tylko miejsca, które mają najnowszą kopię. Gdy miejsce znów odpowiada, jego linia i awaria znikają. Wiersz kopii zapasowej na ekranie zadań w tle mówi to samo: czeka, dopóki kopia jest należna, i potrzebuje ciebie tylko przy awarii, którą nazywa ten ekran.

## Przywracanie się nie udało

- **Ten klucz nie otwiera tej kopii.** Wpisany klucz nie jest tym, który ją zapieczętował. Jeśli zmieniłeś klucz, kopia może być sprzed zmiany. Spróbuj starego.
- **Ta kopia należy do innego konta.** Zaloguj się na to konto, żeby ją przywrócić.
- **Plik kopii jest pusty lub go brakuje.** Plik nie dotarł w całości. Pobierz go jeszcze raz.

Nic z przywracania, które się zatrzymało, nie jest stosowane. Wznawia się samo przy następnym uruchomieniu albo możesz je **{{label backup.discardImport}}**, a twoja biblioteka zostaje taka, jaka jest.
