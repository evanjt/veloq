---
title: "Jak zapieczętowane są kopie zapasowe"
description: "Z czego składa się zapieczętowany plik kopii, jakie klucze go otwierają, kiedy powstaje kopia i jak długo każde miejsce docelowe trzyma stare."
sidebar:
  order: 1
translatedFrom: f3d9b18d895e35a07840c0ffea11ebba847cb92c
claims:
  - says: Every encrypted file starts with the eight letters VQSEALED, a format version and a header length, then a JSON header, then the encrypted body.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/seal/mod.rs#MAGIC
  - says: The body is encrypted with AES-256-GCM under a random data key, and the whole header is authenticated with it.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/seal/layout.rs#Aes256Gcm
  - says: The data key is wrapped once under the recovery key, with Argon2id, and once under the platform key, with HKDF-SHA256.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/seal/platform.rs#INFO_LABEL
  - says: A reader refuses a header that asks for more memory, passes or lanes than the format allows.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/seal/layout.rs#MAX_M_KIB
  - says: Changing the recovery key makes a whole new data key and key id, and the old recovery key opens nothing sealed under the new one.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/seal/backup_key.rs#make_backup_key_with
  - says: The recovery key is 16 random bytes written as 26 letters and digits, and spaces, hyphens and letter case do not matter when it is typed.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/seal/backup_key.rs#normalise_recovery_key
  - says: A sealed backup file is one of five kinds, a record, a month of activities, the list of those months, the wellness rows and the recorded strength sessions.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/seal/layout.rs#Kind
  - says: A month of activities, the list of months, the wellness rows and the strength sessions carry no wraps, and name their key by its id.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/seal/pack.rs#pack_name
  - says: Backups are written and sent only once the recovery key is saved.
    proof: src/features/settings/lib/autobackup/autoBackup.ts#SEAL_WITHHELD
  - says: A run is throttled to one a day, and on opening the app a run starts when the last is more than seven days old or a copy is still owed.
    proof: src/features/settings/lib/autobackup/autoBackup.ts#STALE_INTERVAL_MS
  - says: Each record copy is downloaded again and compared by size and SHA-256 before it counts.
    proof: src/features/settings/lib/autobackup/autoBackup.ts#verifyCarrierCopy
  - says: Each month of activities is sent with a check too.
    proof: src/features/settings/lib/autobackup/ridePacks.ts#putVerified
  - says: The record copy written on the phone each run is carried by the iPhone device backup, and Android's own backup is off for the app.
    proof: src/shared/storage/platformRecord.ts#PLATFORM_RECORD_FILE
  - says: What a backup holds is chosen in three scopes, and the defaults differ between Android and iPhone.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/seal/scope_choice.rs#default_on
  - says: No backup carries the coordinates of the export home, only that one was set.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/record_backup.rs#EXPORT_HOME
  - says: Google Drive and iCloud Drive prune old copies, WebDAV and folders do not.
    proof: src/features/settings/lib/autobackup/backends/retention.ts#backupsToPrune
  - says: A plain zip an earlier version left on a destination stays there until you delete it in the backup history.
    proof: src/features/settings/lib/backup/deleteBackupEntry.ts#deleteActionFor
  - says: The file kinds the app restores are .sealed, .zip, .veloq and .veloqdb, told apart by their first bytes.
    proof: src/features/settings/lib/backup/backupFileKind.ts#SIGNATURES
---

Kopia zapasowa jest zapieczętowana, zanim opuści telefon. Ta strona mówi, co to znaczy, żebyś mógł to ocenić, i co Veloq robi z kopiami.

Włączasz kopie, wybierasz, dokąd idą, i trzymasz klucz odzyskiwania w **{{label backup.title}}**, do którego dojdziesz z Ustawień, z grupy {{label settings.groupKeeps}}.

{{walk settings-backup}}

## Dwa klucze, jeden klucz danych

Każda kopia jest szyfrowana losowym **kluczem danych**, utworzonym raz dla twojej biblioteki. Klucz danych nigdy nie jest przechowywany gołym. Jest przechowywany owinięty, czyli zaszyfrowany innym kluczem, a kopia może zawierać dwa owinięcia:

| Owinięcie | Otwierane przez | Wykonane z użyciem |
|---|---|---|
| Odzyskiwanie | Klucz odzyskiwania, który wpisałeś lub wkleiłeś | Argon2id, potem AES-256-GCM |
| Platforma | Losowy klucz, który dla ciebie trzyma konto twojego telefonu | HKDF-SHA256, potem AES-256-GCM |

Klucz platformy żyje w iCloud Keychain na iPhonie i w Google Block Store na Androidzie, tam gdzie dostępna jest kopia zapasowa szyfrowana end-to-end. Istnieje po to, żeby przywracanie na nowym telefonie zalogowanym na to samo konto mogło obejść się bez pisania. Veloq próbuje go najpierw po cichu i prosi o klucz odzyskiwania, gdy plik się nim nie otwiera. Na komputerze nie da się go użyć, działa tylko klucz odzyskiwania.

Zmiana klucza odzyskiwania tworzy zupełnie nowy klucz danych, więc stary klucz odzyskiwania od tej chwili nie otwiera niczego, co zapieczętowano. Wszystko jest szyfrowane od nowa nowym kluczem i wysyłane od nowa do każdego miejsca docelowego. Plik wykonany starym kluczem nadal potrzebuje starego klucza.

### Klucz odzyskiwania

To 16 losowych bajtów, pokazanych jako 26 liter i cyfr (od A do Z i od 2 do 7) w grupach po cztery, z ostatnią grupą po dwa. Gdy wpisujesz go z powrotem, spacje, myślniki i wielkość liter są ignorowane. Jest pokazywany po tym, jak własna blokada telefonu potwierdzi, że to ty, przez Face ID, Touch ID, odcisk palca albo PIN telefonu, jeśli telefon ma ustawioną blokadę, a **{{label backup.recoveryKeyChange}}** tworzy nowy.

Żadna kopia nie jest zapisywana ani wysyłana, dopóki klucz nie jest zapisany, więc kopia nigdy nie jest zapieczętowana kluczem, którego nie mógłbyś odzyskać. Telefon, który miał włączoną automatyczną kopię i nie ma zapisanego klucza, pokazuje **{{label backup.pausedForKey}}**, dopóki go nie zapiszesz.

| Masz | Wynik |
|---|---|
| Klucz odzyskiwania i kopię | Przywraca się na dowolnym telefonie albo otwiera na komputerze |
| Stary telefon, który jeszcze działa | Zmień na nim klucz odzyskiwania i zrób kopię jeszcze raz |
| Brak klucza odzyskiwania | Nie da się otworzyć owinięciem odzyskiwania. Nikt nie trzyma zapasowego |

Czy przywracanie bez klucza odzyskiwania otwiera się kluczem platformy, nie zostało sprawdzone na urządzeniach na potrzeby tej strony i nie jest tu obiecane.

## Plik

Zapieczętowany plik ma taki układ:

| Część | Rozmiar | Zawiera |
|---|---|---|
| Magic | 8 bajtów | Litery `VQSEALED` |
| Wersja formatu | 2 bajty | 1 |
| Długość nagłówka | 4 bajty | Little-endian, do 64 KiB |
| Nagłówek | tyle, ile mówi | JSON: rodzaj, ustawienia wyprowadzania klucza, szyfr, identyfikator klucza, owinięcia oraz nonce i kodowanie danych |
| Treść | reszta | Dane, zaszyfrowane AES-256-GCM |

Cały nagłówek jest uwierzytelniany razem z treścią, więc zmiana któregokolwiek jego pola sprawia, że plik zawodzi, zanim odczytany zostanie choć jeden bajt. Wyprowadzanie klucza żąda {{fact seal.memoryMiB}} MiB pamięci, {{fact seal.passes}} przebiegów i {{fact seal.lanes}} ścieżki. Czytnik odrzuca nagłówek, który żąda więcej niż {{fact seal.mostMemoryMiB}} MiB, {{fact seal.mostPasses}} przebiegów albo {{fact seal.mostLanes}} ścieżek, bo nagłówek jest czytany, zanim cokolwiek w nim zostanie sprawdzone. [Pliki, które Veloq czyta i zapisuje](../file-formats/) opisują na poziomie bajtów to, co zawiera treść.

### Pięć rodzajów pliku

| Rodzaj | Zawiera | Niesie owinięcia |
|---|---|---|
| Rekord | Twoje nazwy, odcinki i ustawienia | Tak |
| Miesiąc aktywności | Jeden miesiąc kalendarzowy aktywności | Nie |
| Lista miesięcy | Które miesiące trzyma miejsce docelowe | Nie |
| Samopoczucie | Wiersze snu, tętna spoczynkowego, HRV i wagi oraz twoje imię, płeć i datę urodzenia | Nie |
| Aktywność | Sesje siłowe, które nagrałeś | Nie |

Tylko rekord niesie owinięcia. Pozostałe cztery są szyfrowane tym samym kluczem danych i nazywają go po identyfikatorze, więc miejsce docelowe trzyma jedną kopię owinięć, a nie po jednej na plik. Konsekwencja jest taka, że rekord musi leżeć obok aktywności: sam miesiąc aktywności nie da się otworzyć.

Nazwy idą tym samym wzorem. Rekord to `veloq-backup-YYYY-MM-DD-HHMMSS.sealed`. Pozostałe niosą identyfikator klucza, zapisany małymi literami i cyframi: `veloq-pack-<key id>-YYYY-MM.sealed` dla miesiąca, `veloq-packs-<key id>.manifest.sealed` dla listy, `veloq-wellness-<key id>.sealed` i `veloq-activity-<key id>.sealed`.

## Co zawiera kopia

Wybierasz trzy zakresy w **{{label backup.sectionDestinations}}**, w **{{label backup.sectionWhat}}**:

| Zakres | Zawiera | Na Androidzie | Na iPhonie |
|---|---|---|---|
| {{label backup.scopeMetadata}} | Nazwy i edycje odcinków, ustawienia | Zawsze | Zawsze |
| {{label backup.scopeActivity}} | Pliki aktywności, strumienie i liczby z nich wyliczone | Włączone | Wyłączone, poza miejscami, gdzie telefon już wysłał aktywności |
| {{label backup.scopeWellness}} | Sen, tętno spoczynkowe, HRV, waga | Włączone | Wyłączone |

To ustawienia domyślne, zanim wybierzesz. W żadnej kopii nigdy nie ma: danych logowania i kluczy, wyborów dotyczących Garmina, zgody na wysyłanie, informacji, dokąd doczytano każde źródło zdrowia, stanu Co nowego i karty wsparcia, czasu ostatniej synchronizacji ani współrzędnych twojego domu eksportu. Kopia mówi tylko, że dom ustawiono, i podaje jego promień, więc po przywróceniu ustawiasz dom jeszcze raz.

## Kiedy powstaje kopia

- Po synchronizacji i gdy aplikacja idzie w tło, najwyżej raz na 24 godziny.
- Przy otwarciu aplikacji, gdy automatyczna kopia jest włączona, a ostatnia ma ponad 7 dni, albo gdy kopia jest jeszcze zaległa.
- Po odzyskaniu połączenia, tylko żeby wysłać kopię, która jest jeszcze zaległa.
- Gdy włączysz **{{label backup.autoBackup}}**, od razu.

Nie ma nocnego harmonogramu: aplikacja musi być otwarta. Każda kopia rekordu jest potem odczytywana z miejsca docelowego i porównywana rozmiarem oraz SHA-256 z tym, co wysłano, a kopia, która się różni, nie liczy się jako kopia zapasowa i jest wysyłana ponownie. Miesiąc aktywności jest wysyłany z własnym sprawdzeniem. Miejsce docelowe, które zawiodło, jest ponawiane samo.

## Dokąd idą kopie

Każdy przebieg zapisuje też rekord na samym telefonie, w miejsce poprzedniego. Własna kopia urządzenia iPhone'a niesie ten plik, więc telefon ustawiony z niej go znajduje. Własna kopia Androida jest dla Veloq wyłączona i niczego nie niesie.

| Miejsce docelowe | Zawiera | Stare kopie |
|---|---|---|
| Folder | Wszystkie wybrane zakresy, poza folderem w iCloud Drive, który przyjmuje tylko nazwy, odcinki i ustawienia | Zostają |
| Google Drive (Android) | Wszystkie wybrane zakresy, w ukrytym folderze, który może otworzyć tylko Veloq | Przycinane |
| iCloud Drive (iPhone) | Tylko nazwy, odcinki i ustawienia | Przycinane |
| WebDAV, na przykład Nextcloud | Wszystkie wybrane zakresy, w folderze o nazwie Veloq | Zostają |

iCloud Drive przyjmuje tylko nazwy, odcinki i ustawienia. Włączenie danych aktywności albo samopoczucia na iPhonie zatrzymuje kopie do iCloud, po ostrzeżeniu.

Adres WebDAV może zaczynać się od `http://` na dowolnym hoście. Aplikacja najpierw pyta serwer, czy odpowiada przez `https://`, i przełącza się na ten adres, gdy tak. Gdy odpowiada tylko przez `http://`, aplikacja ostrzega, że hasło idzie bez szyfrowania. Nowe kopie są szyfrowane, zanim opuszczą telefon, tak czy inaczej.

### Co zostawia przycinanie

Google Drive i iCloud Drive to przestrzeń, której nie możesz przeglądać w aplikacji, więc kopia dziennie rosłaby bez końca. Po każdym przebiegu zostawiają one poniższe, a resztę usuwają:

- {{fact backup.keepNewest}} najnowszych kopii;
- najnowszą kopię z każdego z {{fact backup.keepWeeks}} ostatnich tygodni, w których jakaś jest, przy tygodniach zaczynających się w poniedziałek;
- najnowszą kopię z każdego z {{fact backup.keepMonths}} ostatnich miesięcy, w których jakaś jest.

Liczy tygodnie i miesiące, w których jest kopia, a nie tygodnie kalendarzowe, więc długa przerwa nie kosztuje cię kopii po obu jej stronach. Kopia właśnie zapisana nigdy nie jest usuwana, a przebieg, którego własnej kopii nie ma na liście, nic nie usuwa. Foldery i WebDAV rosną, dopóki ich nie uporządkujesz.

### Starsze zwykłe kopie

Poprzednie wydanie zapisywało niezaszyfrowane zipy. Veloq nie usuwa ich za ciebie, bo nic na telefonie nie dowodzi, które zipy zapisał. Zostają w miejscu docelowym, czytelne dla każdego, kto ma dostęp do tego miejsca, dopóki ich nie usuniesz. Otwórz historię kopii, wybierz zwykłą kopię i usuń ją. Tam, gdzie historia nie oferuje usuwania, skasuj plik we własnej aplikacji tego miejsca. Zwykłe zipy są nadal czytane: przywracanie przyjmuje `.sealed`, `.zip`, stary plik ustawień `.veloq` i starą kopię bazy `.veloqdb`.

## Dane zdrowotne

Zanim zapieczętowana kopia zawierająca dane z Health Connect albo Apple Health gdziekolwiek trafi, aplikacja pyta raz o każde z tych dwóch i nic nie wysyła, dopóki się nie zgodzisz.
