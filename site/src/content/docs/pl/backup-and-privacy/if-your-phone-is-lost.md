---
title: "Jeśli telefon zginie"
description: "Co wyłączyć i w jakiej kolejności, gdy telefon z twoją biblioteką zginął albo został skradziony."
sidebar:
  order: 9
translatedFrom: 2c85a7474d4ba052aa2a597688cc562942ffee26
claims:
  - says: Nobody can reach into a lost phone from outside, Veloq included.
    proof: site/static/privacy/index.html
  - says: Find My and Find My Device are the platform's own services. Erasing the phone removes Veloq and the library on it.
    proof: site/static/privacy/index.html
  - says: Removing Veloq in intervals.icu settings stops the phone reading your account, and does not delete your activities there.
    proof: site/static/privacy/index.html
  - says: The WebDAV login for automatic backup is kept on the phone, so a new password stops it writing there.
    proof: src/features/settings/lib/autobackup/backends/webdavBackend.ts
  - says: Removing Veloq at Google gives back the Drive access automatic backup uses. Backups already written stay in Drive.
    proof: src/features/settings/lib/autobackup/backends/googleDriveBackend.ts#forgetGoogleDrive
  - says: A Garmin Personal key signs the phone in to Garmin, and is deleted at Garmin.
    proof: src/features/auth/lib/garminSignIn.ts
  - says: A computer linked to the phone stays linked until it is unlinked on that computer.
    proof: web/connect/UnlinkDialog.tsx
  - says: A restore brings back the library from a destination you set up, or from a backup file.
    proof: src/features/settings/components/backup/BackupRestore.tsx
  - says: Changing the recovery key keeps the old key in use until the new one is saved.
    proof: src/features/settings/lib/backup/backupKey.ts#changeRecoveryKey
  - says: A file exported or copied before the change still opens with the old key.
    proof: src/i18n/locales/en-GB.json#recoveryKeyChangeMessage
  - says: A lost recovery key leaves nobody able to open the backups it sealed, Veloq included.
    proof: src/i18n/locales/en-GB.json#recoveryKeyLostFinal
  - says: On a first launch, Start without it begins an empty library, and activities come back from the sources you connect.
    proof: src/i18n/locales/en-GB.json#recoveryKeyStartWithoutNote
---

Rób to po kolei. Każdy krok zamyka jedno miejsce, do którego zgubiony telefon nadal sięga. Najpierw sam telefon, bo tylko platforma może do niego sięgnąć.

## Po kolei

1. **Zablokuj albo wymaż telefon.** Użyj Znajdź mój iPhone na iPhonie albo Znajdź urządzenie na Androidzie. Wymazanie telefonu usuwa Veloq i bibliotekę na nim.
2. **Usuń Veloq w ustawieniach intervals.icu.** Telefon może czytać twoje konto, dopóki tego nie zrobisz. Twoje aktywności zostają w intervals.icu, nietknięte.
3. **Zmień hasło na serwerze WebDAV.** Pomiń to, jeśli nie robiłeś kopii na serwer WebDAV. Automatyczna kopia trzyma login na telefonie.
4. **Usuń Veloq ze swojego konta Google.** Pomiń to, jeśli nie robiłeś kopii na Google Drive. Kopie już zapisane zostają na twoim Dysku, dopóki ich nie usuniesz.
5. **Usuń klucz Garmina w Garminie.** Pomiń to, jeśli nie logowałeś się do Garmina kluczem. Klucz jest trzymany na telefonie.
6. **Rozłącz stary telefon na każdym komputerze.** Otwórz listę urządzeń w [Connect](../../connect/linking-a-computer/) na każdym połączonym komputerze i rozłącz tam telefon.
7. **Przywróć na nowym telefonie.** Zaloguj się, potem postępuj według [Przenosin na inny telefon](../moving-phones/). Przywracaj dopiero wtedy, gdy zgubiony telefon nie może już pisać do twojej kopii.
8. **Wymień klucz odzyskiwania, jeśli był trzymany na zgubionym telefonie.** Zrób nowy klucz po przywróceniu. Kopie używają starego klucza, dopóki nowy nie zostanie zapisany. Plik, który wyeksportowałeś albo skopiowałeś gdzie indziej, nadal otwiera się starym kluczem.

## Czego nie da się cofnąć

Nikt nie sięgnie do zgubionego telefonu z zewnątrz. Veloq nie może go stąd wyczyścić, zablokować ani zatrzymać. Powyższe kroki zamykają to, do czego telefon sięga. Nie usuwają tego, co telefon już ma.

Jeśli klucz odzyskiwania był trzymany tylko na zgubionym telefonie, nikt nie otworzy kopii, które nim zapieczętowano. Veloq też nie.

## Start bez klucza

Na nowym telefonie Veloq prosi o klucz odzyskiwania, gdy znajdzie zapieczętowaną kopię. Jeśli nie masz klucza, wybierz **Nie mam tego klucza**, potem **Zacznij bez niego**. Veloq zaczyna z pustą biblioteką i nic nie jest usuwane. Aktywności wracają z intervals.icu i innych podłączonych źródeł. Edycje, nazwy odcinków i ustawienia, które miała tylko ta kopia, nie wracają. Kopia zostaje tam, gdzie jest, więc klucz znaleziony później nadal może ją otworzyć z Ustawień.
