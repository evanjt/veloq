---
title: "Kopia zapasowa i prywatność w pięć minut"
description: "Gdzie w aplikacji mieszka kopia zapasowa, klucz odzyskiwania, o który prosi najpierw, i dokąd trafia kopia."
sidebar:
  order: 2
translatedFrom: 7d53679b204c099f96cdbd6fec85e62533eaaa12
claims:
  - says: A backup runs each day after sync when Automatic backup is on.
    proof: src/i18n/locales/en-GB.json#autoBackupScope
  - says: Backups wait until the recovery key is saved, and the screen leads with Save recovery key until it is. Exports do not wait.
    proof: src/features/settings/lib/backup/backupLeadAction.ts#backupLeadAction
  - says: Backup can go to this device, a folder, a WebDAV or Nextcloud server, and Google Drive; iPhones also offer iCloud Drive.
    proof: src/features/settings/components/backup/BackupDestinations.tsx
  - says: On an iPhone the device copy comes back on a new phone from the iPhone's own backup.
    proof: src/i18n/locales/en-GB.json#changesBackupCaption
  - says: On Android the device copy is off until you turn it on, and then it is kept in Documents/Veloq unless you pick another folder.
    proof: src/shared/native/backupFolder.ts#SHARED_BACKUP_FOLDER
  - says: Under Catching up, the screen says why the original files download, a few at a time in the background, and that nothing else waits for them.
    proof: src/features/settings/components/backup/CatchUpSection.tsx
---

Otwórz **{{label backup.title}}** w Ustawieniach.

{{walk settings-backup}}

## O co prosi najpierw

Świeża instalacja pokazuje **{{label backup.pausedForKeyAction}}** i mówi, że kopie czekają, aż to zrobisz. To nie jest marudzenie. Każda kopia jest pieczętowana kluczem odzyskiwania, a kopia, której nie możesz otworzyć, to żadna kopia. Zapisz klucz raz, a czekająca kopia się wykona. Eksport zrobiony wcześniej to plik, który wybierasz, i tylko jego postać zaszyfrowana potrzebuje klucza. [Klucz odzyskiwania](../recovery-key/) mówi jak.

## Potem ją włącz

**{{label backup.autoBackup}}** robi kopię każdego dnia po synchronizacji. Nazwy twoich odcinków, edycje i ustawienia są w niej zawsze. Pliki aktywności, strumienie i samopoczucie to osobne wybory w **{{label backup.sectionDestinations}}**.

{{walk backup-destinations}}

Kopia idzie tylko tam, gdzie ją skierujesz: na to urządzenie, do folderu, na serwer WebDAV lub Nextcloud albo do Google Drive. Na iPhonie jest też iCloud Drive, tylko na nazwy, odcinki i ustawienia, bo Apple nie zezwala na dane o zdrowiu i kondycji w iCloud.

Kopię na urządzeniu warto zapamiętać. Na iPhonie jest trzymana wewnątrz aplikacji, więc odinstalowanie Veloq ją usuwa, a na nowy iPhone przenosi ją własna kopia iPhone'a. Na Androidzie jest wyłączona, dopóki jej nie włączysz, a potem trafia domyślnie do Documents/Veloq, które przeżywa odinstalowanie, ale nie zgubiony telefon, i nic na telefonie z Androidem nie przenosi się na nowy. Utratę telefonu przeżywa folder, serwer albo Dysk, więc dodaj któryś. Dysk jest tylko na Androidzie, a jego kopii nie da się przywrócić na iPhonie, więc wybierz folder albo serwer, jeśli możesz zmienić platformę.

## Doganianie

Od wersji 0.5 Veloq trzyma na telefonie plik oryginalny każdej aktywności, więc twoja biblioteka jest twoja do kopiowania. Dopóki pliki są jeszcze należne, **{{label backup.catchUpTitle}}** o tym mówi i podaje tempo. Przychodzą po kilka naraz w tle i nic innego na nie nie czeka.

## Dwie rzeczy warte zrobienia najpierw

1. Zapisz klucz odzyskiwania.
2. Dodaj jedno miejsce docelowe, które nie jest telefonem.

## Gdy coś wygląda źle

Kopia, która się nie udaje, mówi dlaczego na tym ekranie. [Gdy coś pójdzie nie tak](../when-something-goes-wrong/) czyta każdy komunikat.
