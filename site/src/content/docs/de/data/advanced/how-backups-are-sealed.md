---
title: Wie Backups versiegelt werden
description: Woraus eine versiegelte Backup-Datei besteht, welche Schlüssel sie öffnen, wann eine Kopie geschrieben wird und wie lange jedes Ziel alte Kopien behält.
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

Ein Backup wird versiegelt, bevor es das Telefon verlässt. Diese Seite sagt, was das bedeutet, damit du es beurteilen kannst, und was Veloq mit den Kopien macht.

Backups schaltest du ein, das Ziel wählst du aus und den Wiederherstellungsschlüssel bewahrst du auf unter **{{label backup.title}}**, das du in den Einstellungen unter {{label settings.groupKeeps}} erreichst.

{{walk settings-backup}}

## Zwei Schlüssel, ein Datenschlüssel

Jedes Backup wird mit einem zufälligen **Datenschlüssel** verschlüsselt, der einmal für deine Bibliothek erzeugt wird. Der Datenschlüssel wird nie unverpackt gespeichert. Er wird umhüllt gespeichert, das heißt unter einem anderen Schlüssel verschlüsselt, und ein Backup kann zwei Hüllen enthalten:

| Hülle | Geöffnet von | Erzeugt mit |
|---|---|---|
| Wiederherstellung | Dem Wiederherstellungsschlüssel, den du eingetippt oder eingefügt hast | Argon2id, dann AES-256-GCM |
| Plattform | Einem zufälligen Schlüssel, den das Konto deines Telefons für dich aufbewahrt | HKDF-SHA256, dann AES-256-GCM |

Der Plattformschlüssel liegt auf dem iPhone im iCloud-Schlüsselbund und auf Android im Block Store von Google, wo ein Ende-zu-Ende-verschlüsseltes Backup verfügbar ist. Er existiert, damit eine Wiederherstellung auf einem neuen Telefon, das mit demselben Konto angemeldet ist, ohne Tippen auskommt. Veloq probiert ihn zuerst stillschweigend und fragt nach dem Wiederherstellungsschlüssel, wenn er die Datei nicht öffnet. Auf einem Computer lässt er sich nicht verwenden, dort geht nur der Wiederherstellungsschlüssel.

Änderst du deinen Wiederherstellungsschlüssel, entsteht ein ganz neuer Datenschlüssel, und der alte Wiederherstellungsschlüssel öffnet von da an nichts mehr, was neu versiegelt wurde. Alles wird unter dem neuen Schlüssel neu verschlüsselt und erneut an jedes Ziel gesendet. Eine Datei, die unter dem alten Schlüssel entstanden ist, braucht weiterhin den alten Schlüssel.

### Der Wiederherstellungsschlüssel

Er besteht aus 16 zufälligen Bytes, dargestellt als 26 Buchstaben und Ziffern (A bis Z und 2 bis 7) in Vierergruppen mit einer letzten Gruppe aus zwei. Beim Zurücktippen werden Leerzeichen, Bindestriche und Groß- und Kleinschreibung ignoriert. Er wird angezeigt, nachdem die eigene Sperre deines Telefons bestätigt hat, dass du es bist, mit Face ID, Touch ID, Fingerabdruck oder der PIN des Telefons, sofern das Telefon eine Sperre eingerichtet hat. Mit **{{label backup.recoveryKeyChange}}** erzeugst du einen neuen.

Kein Backup wird geschrieben oder gesendet, bevor der Schlüssel gespeichert ist, damit nie ein Backup unter einem Schlüssel versiegelt wird, den du nicht wiederbekommen könntest. Ein Telefon, bei dem das automatische Backup an ist und kein Schlüssel gespeichert wurde, zeigt **{{label backup.pausedForKey}}**, bis du ihn speicherst.

| Du hast | Ergebnis |
|---|---|
| Den Wiederherstellungsschlüssel und ein Backup | Lässt sich auf jedem Telefon wiederherstellen oder auf einem Computer öffnen |
| Ein altes Telefon, das noch funktioniert | Ändere dort den Wiederherstellungsschlüssel und sichere erneut |
| Keinen Wiederherstellungsschlüssel | Lässt sich über die Wiederherstellungshülle nicht öffnen. Niemand hat einen Ersatz |

Ob eine Wiederherstellung ohne Wiederherstellungsschlüssel über den Plattformschlüssel klappt, wurde für diese Seite nicht auf Geräten ausprobiert, und es wird hier nicht versprochen.

## Die Datei

Eine versiegelte Datei ist so aufgebaut:

| Teil | Größe | Enthält |
|---|---|---|
| Magic | 8 Bytes | Die Buchstaben `VQSEALED` |
| Formatversion | 2 Bytes | 1 |
| Header-Länge | 4 Bytes | Little-Endian, bis zu 64 KiB |
| Header | so lang, wie er angibt | JSON: die Art, die Einstellungen der Schlüsselableitung, die Chiffre, die Schlüssel-ID, die Hüllen sowie Nonce und Kodierung der Nutzdaten |
| Body | der Rest | Die Nutzdaten, verschlüsselt mit AES-256-GCM |

Der gesamte Header wird zusammen mit dem Body authentifiziert. Ändert man irgendein Feld darin, scheitert die Datei, bevor ein Byte gelesen wird. Die Schlüsselableitung verlangt {{fact seal.memoryMiB}} MiB Speicher, {{fact seal.passes}} Durchläufe und {{fact seal.lanes}} Lane. Ein Leser lehnt einen Header ab, der mehr als {{fact seal.mostMemoryMiB}} MiB, {{fact seal.mostPasses}} Durchläufe oder {{fact seal.mostLanes}} Lanes verlangt, denn der Header wird gelesen, bevor irgendetwas darin geprüft ist. [Dateien, die Veloq liest und schreibt](../file-formats/) beschreibt auf Byte-Ebene, was der Body enthält.

### Fünf Arten von Dateien

| Art | Enthält | Trägt die Hüllen |
|---|---|---|
| Datensatz | Deine Namen, Abschnitte und Einstellungen | Ja |
| Monat mit Aktivitäten | Ein Kalendermonat mit Aktivitäten | Nein |
| Liste der Monate | Welche Monate ein Ziel enthält | Nein |
| Wellness | Zeilen zu Schlaf, Ruhepuls, HRV und Gewicht sowie dein Name, Geschlecht und Geburtsdatum | Nein |
| Aktivität | Krafteinheiten, die du aufgezeichnet hast | Nein |

Nur der Datensatz trägt die Hüllen. Die anderen vier sind mit demselben Datenschlüssel verschlüsselt und nennen ihn bei seiner ID, sodass ein Ziel eine Kopie der Hüllen hält und nicht eine pro Datei. Daraus folgt: Der Datensatz muss neben den Aktivitäten liegen, denn ein Monat mit Aktivitäten allein lässt sich nicht öffnen.

Auch die Namen folgen einem Muster. Der Datensatz heißt `veloq-backup-YYYY-MM-DD-HHMMSS.sealed`. Die anderen tragen die Schlüssel-ID, in Kleinbuchstaben und Ziffern geschrieben: `veloq-pack-<key id>-YYYY-MM.sealed` für einen Monat, `veloq-packs-<key id>.manifest.sealed` für die Liste, `veloq-wellness-<key id>.sealed` und `veloq-activity-<key id>.sealed`.

## Was ein Backup enthält

Drei Bereiche wählst du unter **{{label backup.sectionDestinations}}**, in **{{label backup.sectionWhat}}**:

| Bereich | Enthält | Auf Android | Auf dem iPhone |
|---|---|---|---|
| {{label backup.scopeMetadata}} | Abschnittsnamen und Änderungen, Einstellungen | Immer | Immer |
| {{label backup.scopeActivity}} | Aktivitätsdateien, Datenströme und die daraus berechneten Werte | An | Aus, außer wo das Telefon schon Aktivitäten gesendet hat |
| {{label backup.scopeWellness}} | Schlaf, Ruhepuls, HRV, Gewicht | An | Aus |

Das sind die Voreinstellungen, bevor du wählst. In keinem Backup stecken: Zugangsdaten und Schlüssel, die Garmin-Auswahl, die Upload-Freigabe, wie weit jede Gesundheitsquelle gelesen wurde, der Stand von „Neu in dieser Version“ und der Unterstützungskarte, der Zeitpunkt der letzten Synchronisierung und die Koordinaten deines Export-Zuhauses. Das Backup sagt nur, dass ein Zuhause gesetzt war, und nennt seinen Radius, sodass du das Zuhause nach einer Wiederherstellung neu setzt.

## Wann eine Kopie geschrieben wird

- Nach einer Synchronisierung und wenn die App in den Hintergrund geht, höchstens einmal alle 24 Stunden.
- Beim Öffnen der App, wenn das automatische Backup an ist und die letzte Kopie mehr als 7 Tage alt ist oder wenn noch eine Kopie aussteht.
- Beim erneuten Verbinden nur, um eine Kopie zu senden, die noch aussteht.
- Wenn du **{{label backup.autoBackup}}** einschaltest, sofort.

Einen nächtlichen Zeitplan gibt es nicht: Die App muss geöffnet gewesen sein. Jede Datensatzkopie wird danach vom Ziel zurückgelesen und nach Größe und SHA-256 mit dem Gesendeten verglichen. Eine abweichende Kopie zählt nicht als Backup und wird erneut gesendet. Ein Monat mit Aktivitäten wird mit einer eigenen Prüfung gesendet. Ein Ziel, bei dem es nicht geklappt hat, wird von selbst erneut versucht.

## Wohin die Kopien gehen

Jeder Durchlauf schreibt den Datensatz außerdem auf das Telefon selbst und ersetzt den letzten. Das Geräte-Backup des iPhones enthält diese Datei, sodass ein Telefon, das daraus eingerichtet wird, sie findet. Das eigene Backup von Android ist für Veloq ausgeschaltet und enthält nichts.

| Ziel | Enthält | Alte Kopien |
|---|---|---|
| Ein Ordner | Alle gewählten Bereiche, außer bei einem Ordner in iCloud Drive, der nur Namen, Abschnitte und Einstellungen aufnimmt | Bleiben |
| Google Drive (Android) | Alle gewählten Bereiche, in einem versteckten Ordner, den nur Veloq öffnen kann | Werden aufgeräumt |
| iCloud Drive (iPhone) | Nur Namen, Abschnitte und Einstellungen | Werden aufgeräumt |
| WebDAV, etwa Nextcloud | Alle gewählten Bereiche, in einem Ordner namens Veloq | Bleiben |

iCloud Drive nimmt nur Namen, Abschnitte und Einstellungen auf. Schaltest du auf einem iPhone Aktivitätsdaten oder Wellness ein, stoppen die iCloud-Backups, nach einer Warnung.

Eine WebDAV-Adresse darf auf jedem Host mit `http://` beginnen. Die App fragt zuerst den Server, ob er über `https://` antwortet, und wechselt zu dieser Adresse, wenn er es tut. Antwortet er nur über `http://`, warnt die App, dass das Passwort unverschlüsselt unterwegs ist. Neue Backups werden in beiden Fällen verschlüsselt, bevor sie das Telefon verlassen.

### Was beim Aufräumen bleibt

Google Drive und iCloud Drive sind Speicher, den du in der App nicht durchstöbern kannst, ein Backup am Tag würde sie also endlos wachsen lassen. Nach jedem Durchlauf behalten sie Folgendes und löschen den Rest:

- die neuesten {{fact backup.keepNewest}} Kopien;
- die neueste Kopie jeder der {{fact backup.keepWeeks}} jüngsten Wochen, die eine enthalten, wobei Wochen am Montag beginnen;
- die neueste Kopie jedes der {{fact backup.keepMonths}} jüngsten Monate, die eine enthalten.

Gezählt werden Wochen und Monate, die eine Kopie enthalten, nicht Kalenderwochen. Eine lange Lücke kostet dich also nicht die Kopien davor und danach. Die gerade geschriebene Kopie wird nie gelöscht, und ein Durchlauf, dessen eigene Kopie nicht in der Auflistung steht, löscht nichts. Ordner und WebDAV wachsen, bis du aufräumst.

### Ältere einfache Kopien

Die vorige Version schrieb unverschlüsselte Zip-Dateien. Veloq löscht sie nicht für dich, weil nichts auf dem Telefon beweist, welche Zips es geschrieben hat. Sie bleiben auf dem Ziel, für jeden lesbar, der Zugriff auf diesen Ort hat, bis du sie löschst. Öffne den Backup-Verlauf, wähle eine einfache Kopie und lösche sie. Wo der Verlauf kein Löschen anbietet, entferne die Datei in der App des Ziels. Einfache Zips werden weiterhin gelesen: Eine Wiederherstellung nimmt `.sealed`, `.zip`, die alte `.veloq`-Einstellungsdatei und die alte `.veloqdb`-Datenbankkopie an.

## Gesundheitsdaten

Bevor eine versiegelte Kopie mit Daten aus Health Connect oder Apple Health irgendwohin geht, fragt die App für jede der beiden einmal nach und sendet nichts, bis du zustimmst.
