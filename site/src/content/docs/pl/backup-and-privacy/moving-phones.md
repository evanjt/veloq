---
title: "Przenosiny na inny telefon"
description: "Odzyskanie biblioteki na nowym telefonie, z miejsca docelowego albo z pliku."
sidebar:
  order: 4
translatedFrom: c0571691edff3f46b3a7d968af8dfe51dcf08441
claims:
  - says: On a signed-in library with no activities, a found backup is offered once, and is never applied before it shows which one it is and when it was written.
    proof: src/features/settings/lib/backup/restorePrompt.ts#restorePromptDue
  - says: A sealed record from another library on the phone holds backups until you restore it or replace it, and is never offered on the feed.
    proof: src/features/settings/lib/backup/foreignRecord.ts
  - says: Restoring replaces settings and section names with the backup's.
    proof: src/i18n/locales/en-GB.json#restoreInfo
  - says: A backup can be opened from a file with Import backup.
    proof: src/features/settings/components/backup/BackupRestore.tsx
  - says: The device copy is not listed in Find backups.
    proof: src/i18n/locales/en-GB.json#noBrowsableDestination
  - says: On a new iPhone the device copy comes back from the iPhone's own backup.
    proof: src/i18n/locales/en-GB.json#changesBackupCaption
  - says: On Android nothing on the phone moves to a new one, since Android's own backup is off for Veloq.
    proof: src/plugins/with-android-backup.js#configureManifest
  - says: Each phone keeps its own library, so names and sections changed on one phone do not reach another.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/sections/naming.rs#set_section_name
  - says: Activities arrive on each phone by sync from the services you connect.
    proof: modules/veloqrs/rust/veloqrs/src/net/sync/manager.rs#sync_activities_window
  - says: Google Drive backups restore on Android only, so a folder or server is the way back on an iPhone.
    proof: src/i18n/locales/en-GB.json#carrierGoogleDriveDescription
---

Na nowym telefonie potrzebujesz dwóch rzeczy: swojego logowania i klucza odzyskiwania. Wyjmij klucz, zanim wyczyścisz stary.

## Łatwy sposób

Zaloguj się na nowym telefonie albo zacznij bez konta. Jeśli Veloq znajdzie kopię zapasową, mówi o tym karta w kanale i pokazuje, kiedy została zapisana. Nic nie jest stosowane, dopóki nie powiesz tak. Jeśli powiesz nie, możesz przywrócić w dowolnej chwili z **{{label backup.title}}**.

Jeśli kopia jest zapieczętowana, Veloq prosi o klucz odzyskiwania. Wpisz go ze spacjami albo bez.

## Przywracanie ręczne

Otwórz **{{label backup.sectionRestore}}**.

{{walk backup-restore}}

- **{{label backup.importBackup}}** otwiera zapisany przez ciebie plik kopii.
- **{{label backup.history}}** wylicza kopie w każdym ustawionym miejscu docelowym. Najpierw ustaw to samo miejsce na nowym telefonie, potem stuknij **{{label backup.restoreFromDestination}}**.

Kopii na urządzeniu nie ma na tej liście. Na iPhonie wraca sama, na nowym telefonie, z własnej kopii iPhone'a. Na Androidzie nic z telefonu nie przenosi się na nowy, więc dodaj zamiast tego folder, serwer albo Google Drive. Żeby przywrócić na telefonie, który już ma bibliotekę, dodaj folder albo serwer i zaimportuj stamtąd.

Google Drive jest oferowany tylko na Androidzie, a jego kopie leżą w folderze, który może otworzyć tylko Veloq. Nie da się ich przywrócić na iPhonie. Jeśli możesz przejść z Androida na iPhone'a, dodaj folder albo serwer oprócz Dysku. Twoje aktywności nadal synchronizują się ponownie z intervals.icu albo Garmina.

## Co wraca

Przywracanie zastępuje twoje ustawienia i nazwy odcinków tymi z kopii. Twoje aktywności wracają stamtąd, skąd pochodzą, z intervals.icu albo Garmina, gdy synchronizują się ponownie, a nazwy twoich odcinków znajdują je, gdy tylko dotrą. Aktywności, których nie ma w żadnym podłączonym źródle, są w kopii tylko wtedy, gdy włączyłeś dane aktywności w **{{label backup.sectionDestinations}}**.

Każdy telefon trzyma własną bibliotekę. Nazwy, odcinki, etykiety i sparowane podnoszenia, które zmieniasz na jednym telefonie, nie docierają na drugi. Aktywności docierają, przez usługi, które podłączasz.

## Kopia z innej biblioteki na telefonie

Jeśli telefon już trzyma kopię zapisaną pod inną biblioteką, Veloq przestaje pisać własne kopie, żeby jej nie nadpisać. Nigdy nie oferuje tej kopii na liście biblioteki w użyciu. Otwórz **{{label backup.title}}** i zapis jest nazwany **{{label backup.foreignRecordTitle}}**. **{{label backup.foreignRecordRestore}}** otwiera ten zapis i pyta, zanim cokolwiek zastąpi. **{{label backup.foreignRecordReplace}}** pyta jeszcze raz, po czym pozwala następnej kopii go nadpisać.

## Jedna rzecz, której nie przeniesie

Kopia zapasowa nigdy nie zawiera lokalizacji twojego domu. Po przywróceniu Veloq mówi, że dom został pominięty, i oferuje **{{label backup.setExportHome}}**. Dopóki nie ustawisz go ponownie, eksporty pomijają początek i koniec każdej aktywności. [Pomijanie domu](../leaving-home-out/) mówi dlaczego.
