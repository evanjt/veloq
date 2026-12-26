---
title: "Klucz odzyskiwania"
description: "Czym jest klucz odzyskiwania, gdzie go trzymać i co się dzieje, gdy go zgubisz."
sidebar:
  order: 3
translatedFrom: a775a445f211d564d30f2c1528ebb430234bac3c
claims:
  - says: The key is shown only after the device confirms it is you, and a refusal leaves Unlock to try again.
    proof: src/features/settings/components/RecoveryKeyScreen.tsx#RecoveryKeyScreen
  - says: The key can be copied, saved to a password manager, or saved as a file, and is marked saved when you tap I've saved it, on your word. Typing two of its groups back is an optional check of your copy.
    proof: src/features/settings/components/RecoveryKeyScreen.tsx#markSaved
  - says: Copying the key marks it sensitive on Android, and on iPhone keeps it off other devices and removes it from the clipboard after two minutes.
    proof: src/features/settings/components/RecoveryKeyScreen.tsx#KEY_CLIPBOARD_LIFE_MS
  - says: The key file is written to a folder of its own and deleted at once when you save it to the phone or back out, or the next time Veloq is in front a minute after you shared it, and any copy an older version left is removed at launch.
    proof: src/shared/native/shareFile.ts#shareSecretText
  - says: Saving the key marks it saved on your word, with no check needed, which releases the backups that were waiting for it.
    proof: src/features/settings/lib/backup/backupKey.ts#markRecoverySaved
  - says: Changing the key makes a new key, and backups keep using the old key until the new one is saved. Then everything is encrypted again under the new key, the old key opens nothing made after that, and a file already exported or copied elsewhere still opens with the old key.
    proof: src/features/settings/lib/backup/backupKey.ts#changeRecoveryKey
  - says: The device's own lock is asked before the key is changed.
    proof: src/features/settings/lib/backup/backupKey.ts#changeRecoveryKey
  - says: A backup file asks for the key when it is restored.
    proof: src/i18n/locales/en-GB.json#recoveryKeyPromptBody
  - says: Veloq cannot reset or recover the key, because the key is made on the phone and the backup is sealed under it.
    proof: src/features/settings/lib/backup/backupKey.ts#makeSealedKey
  - says: With the phone in hand, Change makes a new key, and the backups are encrypted again under it once you save it.
    proof: src/features/settings/lib/backup/backupKey.ts#changeRecoveryKey
  - says: Losing both the phone and the key leaves nobody able to open the backup, Veloq included.
    proof: src/features/settings/lib/backup/backupKey.ts#sealUnder
  - says: Activities come back from the services they were synced from after a restore.
    proof: src/i18n/locales/en-GB.json#scopeMetadataCaptionFrom
---

Twoje kopie zapasowe są zapieczętowane. Klucz odzyskiwania je otwiera na telefonie, który nigdy nie widział twojej biblioteki.

Otwórz **{{label backup.sectionRecoveryKey}}** w **{{label backup.title}}**.

{{walk backup-recovery-key}}

{{diagram backup-key-opens-backup}}

## Pokazywanie

Klucz jest pokazywany, gdy telefon potwierdzi, że to ty, blokadą, której już używasz. Jeśli anulujesz, **{{label backup.recoveryKeyUnlock}}** pyta ponownie. Klucz to ciąg krótkich grup i możesz wpisać go z powrotem ze spacjami albo bez.

## Przechowywanie

Wybierz to, co znajdziesz za rok:

- **{{label backup.recoveryKeyCopy}}** wkłada go do schowka, żeby wkleić gdzieś indziej. Android dostaje informację, że tekst jest wrażliwy, więc jest ukryty w podglądach. Na iPhonie nie trafia na twoje inne urządzenia i jest usuwany po dwóch minutach. Android nie ma takiego zegara, więc klucz zostaje tam, dopóki coś innego nie zostanie skopiowane.
- **{{label backup.recoveryKeySavePasswordManager}}** przekazuje go twojemu menedżerowi haseł.
- **{{label backup.recoveryKeySaveFile}}** zapisuje mały plik tekstowy, który możesz wysłać sobie albo wydrukować. Veloq usuwa swoją kopię, gdy zapiszesz plik na telefonie albo się wycofasz. Gdy wysyłasz go przez inną aplikację, kopia jest usuwana przy następnym razie, gdy Veloq jest na wierzchu, minutę lub więcej później, żeby ta aplikacja miała czas go odczytać. Starsze wersje zostawiały kopię w pamięci podręcznej, a Veloq usuwa ją przy uruchomieniu.

Trzymaj go gdzieś indziej niż na telefonie. Klucz, który mieszka tylko na telefonie, który zgubisz, nie jest kluczem odzyskiwania.

Wpis w menedżerze haseł i plik niosą dzień, w którym klucz został zrobiony. Klucz zrobiony innego dnia jest zapisywany jako nowy wpis, więc nie zastępuje tego, który już masz.

## Powiedz Veloq, że to zrobiłeś

Stuknij **{{label backup.recoveryKeyIveSaved}}**, gdy klucz jest gdzieś, gdzie go znajdziesz. Veloq wierzy ci na słowo i idzie dalej, a kopie, które czekały na klucz, są zwolnione. Nie musisz niczego udowadniać.

Jeśli chcesz najpierw mieć pewność, że kopia jest czytelna, stuknij **{{label backup.recoveryKeyCheckCopy}}**. Veloq prosi o dwie grupy klucza. Błędna grupa prosi, żebyś sprawdził i spróbował jeszcze raz, i nic nie jest tracone. Na tym kroku możesz też stuknąć **{{label backup.recoveryKeySkip}}**, żeby oznaczyć klucz jako zapisany bez wpisywania ich. Kopii nadal nie da się otworzyć na nowym telefonie bez klucza, więc zachowaj kopię.

## Jeśli go zgubisz

Kopii zapieczętowanej kluczem, którego nikt nie ma, nie da się otworzyć. Veloq nie może zresetować ani odzyskać klucza, więc wynik zależy od tego, co jeszcze masz.

**Jeśli nadal masz ten telefon**, klucz można wymienić. Stuknij **{{label backup.recoveryKeyChange}}**, gdy własna blokada telefonu potwierdzi, że to ty. Powstaje i jest pokazany nowy klucz. Kopie używają starego klucza, dopóki nie zapiszesz nowego, więc zachowaj stary do tego czasu i nie wyrzucaj go, gdy stukniesz Zmień. Gdy nowy klucz jest zapisany, wszystko jest szyfrowane ponownie pod nim i wysyłane ponownie do każdego miejsca docelowego, a stare kopie tam są usuwane, gdy nowe zostaną potwierdzone. Stary klucz nie otwiera niczego, co powstało potem. Plik, który już wyeksportowałeś albo skopiowałeś gdzie indziej, nadal otwiera się starym kluczem, więc zachowaj stary, dopóki ich nie będzie.

**Jeśli zgubisz zarówno ten telefon, jak i klucz**, nikt nie otworzy kopii, Veloq też nie. To ostateczne. Zaczniesz od nowa od usług i plików, z których pochodziły twoje aktywności.

Jeśli przywracanie prosi o klucz, a ty go nie masz, **{{label backup.recoveryKeyNoKey}}** mówi, gdzie szukać. Otwórz Veloq na starym telefonie, jeśli go jeszcze masz, albo sprawdź menedżer haseł i zapisane pliki. Jeśli żaden nie ma klucza, nikt nie otworzy tej kopii, Veloq też nie.
