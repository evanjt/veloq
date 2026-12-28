---
title: Sådan forsegles backups
description: Hvad en forseglet backupfil er lavet af, hvilke nøgler der åbner den, hvornår en kopi skrives, og hvor længe hver destination beholder gamle.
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

En backup forsegles, før den forlader telefonen. Denne side siger, hvad det betyder, så du kan bedømme det, og hvad Veloq gør med kopierne.

Du slår backups til, vælger hvor de skal hen og gemmer gendannelsesnøglen under **{{label backup.title}}**, som du når fra Indstillinger under {{label settings.groupKeeps}}.

{{walk settings-backup}}

## To nøgler, én datanøgle

Hver backup krypteres med en tilfældig **datanøgle**, lavet én gang til dit bibliotek. Datanøglen gemmes aldrig bar. Den gemmes indpakket, hvilket betyder krypteret under en anden nøgle, og en backup kan rumme to indpakninger:

| Indpakning | Åbnet af | Lavet med |
|---|---|---|
| Gendannelse | Den gendannelsesnøgle, du skrev eller indsatte | Argon2id, så AES-256-GCM |
| Platform | En tilfældig nøgle, din telefons egen konto gemmer for dig | HKDF-SHA256, så AES-256-GCM |

Platformsnøglen ligger i iCloud-nøglering på en iPhone og i Googles Block Store på Android, hvor ende-til-ende-krypteret backup er tilgængelig. Den findes, så en gendannelse på en ny telefon, der er logget ind på den samme konto, ikke behøver nogen indtastning. Veloq prøver den lydløst først og beder om gendannelsesnøglen, når den ikke åbner filen. Den kan ikke bruges på en computer, kun gendannelsesnøglen kan.

Når du ændrer din gendannelsesnøgle, laves der en helt ny datanøgle, så den gamle gendannelsesnøgle ikke åbner noget, der er forseglet fra da af. Alt krypteres igen under den nye nøgle og sendes igen til hver destination. En fil lavet under den gamle nøgle kræver stadig den gamle nøgle.

### Gendannelsesnøglen

Den er 16 tilfældige bytes, vist som 26 bogstaver og cifre (A til Z og 2 til 7) i grupper på fire med en sidste gruppe på to. Når du skriver den ind igen, ignoreres mellemrum, bindestreger og store og små bogstaver. Den vises, efter telefonens egen lås har bekræftet, at det er dig, med Face ID, Touch ID, et fingeraftryk eller telefonens PIN, hvor telefonen har en lås sat, og **{{label backup.recoveryKeyChange}}** laver en ny.

Ingen backup skrives eller sendes, før nøglen er gemt, så en backup aldrig forsegles under en nøgle, du ikke kunne få igen. En telefon, der havde automatisk backup slået til og ingen gemt nøgle, viser **{{label backup.pausedForKey}}**, indtil du gemmer den.

| Du har | Resultat |
|---|---|
| Gendannelsesnøglen og en backup | Gendannes på enhver telefon eller åbnes på en computer |
| En gammel telefon, der stadig virker | Skift gendannelsesnøglen dér og tag backup igen |
| Ingen gendannelsesnøgle | Kan ikke åbnes af gendannelsesindpakningen. Ingen har en reserve |

Om en gendannelse uden gendannelsesnøglen åbner gennem platformsnøglen, er ikke prøvet på enheder til denne side, og det lover vi ikke her.

## Filen

En forseglet fil er bygget sådan:

| Del | Størrelse | Rummer |
|---|---|---|
| Magic | 8 bytes | Bogstaverne `VQSEALED` |
| Formatversion | 2 bytes | 1 |
| Headerlængde | 4 bytes | Little-endian, op til 64 KiB |
| Header | så lang, som den siger | JSON: slaget, indstillingerne for nøgleafledning, chifferen, nøgle-id'et, indpakningerne og nyttelastens nonce og kodning |
| Body | resten | Nyttelasten, krypteret med AES-256-GCM |

Hele headeren autentificeres med bodyen, så at ændre ethvert felt i den får filen til at fejle, før en byte er læst. Nøgleafledningen beder om {{fact seal.memoryMiB}} MiB hukommelse, {{fact seal.passes}} gennemløb og {{fact seal.lanes}} bane. En læser afviser en header, der beder om mere end {{fact seal.mostMemoryMiB}} MiB, {{fact seal.mostPasses}} gennemløb eller {{fact seal.mostLanes}} baner, da headeren læses, før noget i den er tjekket. [Filer, Veloq læser og skriver](../file-formats/) har opbygningen på byteniveau af det, bodyen rummer.

### Fem slags filer

| Slags | Rummer | Bærer indpakningerne |
|---|---|---|
| Post | Dine navne, strækninger og indstillinger | Ja |
| Måned med aktiviteter | Én kalendermåneds aktiviteter | Nej |
| Liste over måneder | Hvilke måneder en destination rummer | Nej |
| Wellness | Rækker med søvn, hvilepuls, HRV og vægt og dit navn, køn og fødselsdato | Nej |
| Aktivitet | Styrkepas, du optog | Nej |

Kun posten bærer indpakningerne. De andre fire krypteres med den samme datanøgle og nævner den ved dens id, så en destination rummer én kopi af indpakningerne og ikke én pr. fil. Konsekvensen er, at posten skal ligge ved siden af aktiviteterne: en måned med aktiviteter alene kan ikke åbnes.

Navne følger det samme mønster. Posten hedder `veloq-backup-YYYY-MM-DD-HHMMSS.sealed`. De andre bærer nøgle-id'et, skrevet med små bogstaver og cifre: `veloq-pack-<key id>-YYYY-MM.sealed` for en måned, `veloq-packs-<key id>.manifest.sealed` for listen, `veloq-wellness-<key id>.sealed` og `veloq-activity-<key id>.sealed`.

## Hvad en backup rummer

Du vælger tre omfang under **{{label backup.sectionDestinations}}**, i **{{label backup.sectionWhat}}**:

| Omfang | Rummer | På Android | På iPhone |
|---|---|---|---|
| {{label backup.scopeMetadata}} | Strækningsnavne og redigeringer, indstillinger | Altid | Altid |
| {{label backup.scopeActivity}} | Aktivitetsfiler, strømme og de tal, der er regnet ud fra dem | Til | Fra, undtagen hvor telefonen allerede har sendt aktiviteter |
| {{label backup.scopeWellness}} | Søvn, hvilepuls, HRV, vægt | Til | Fra |

Det er standarderne, før du vælger. Aldrig i nogen backup er: legitimationsoplysninger og nøgler, Garmin-valgene, uploadtilladelsen, hvor langt hver sundhedskilde er læst, tilstanden af Nyt og af supportkortet, tidspunktet for den sidste synkronisering og koordinaterne for dit eksporthjem. Backuppen siger kun, at et hjem var sat, og dets radius, så efter en gendannelse sætter du hjemmet igen.

## Hvornår en kopi skrives

- Efter en synkronisering og når appen går i baggrunden, højst én gang hver 24. time.
- Når appen åbnes, når automatisk backup er slået til, og den sidste kopi er mere end 7 dage gammel, eller når en kopi stadig skyldes.
- Ved genforbindelse, kun for at sende en kopi, der stadig skyldes.
- Når du slår **{{label backup.autoBackup}}** til, med det samme.

Der er ingen natteplan: appen skal have været åben. Hver postkopi læses så tilbage fra destinationen og sammenlignes på størrelse og SHA-256 med det, der blev sendt, og en kopi, der afviger, tæller ikke som en backup og sendes igen. En måned med aktiviteter sendes med et eget tjek. En destination, der mislykkedes, prøves igen af sig selv.

## Hvor kopier går hen

Hver kørsel skriver også posten på selve telefonen og erstatter den sidste. En iPhones egen enhedsbackup bærer den fil, så en telefon sat op fra den finder den. Androids egen backup er slået fra for Veloq og bærer intet.

| Destination | Rummer | Gamle kopier |
|---|---|---|
| En mappe | Alle valgte omfang, undtagen en mappe inde i iCloud Drive, som kun tager navne, strækninger og indstillinger | Beholdes |
| Google Drive (Android) | Alle valgte omfang, i en skjult mappe, kun Veloq kan åbne | Beskæres |
| iCloud Drive (iPhone) | Kun navne, strækninger og indstillinger | Beskæres |
| WebDAV, som Nextcloud | Alle valgte omfang, i en mappe med navnet Veloq | Beholdes |

iCloud Drive tager kun navne, strækninger og indstillinger. At slå aktivitetsdata eller wellness til på en iPhone stopper iCloud-backups, efter en advarsel.

En WebDAV-adresse kan starte med `http://` på enhver vært. Appen spørger først serveren, om den svarer over `https://`, og skifter til den adresse, når den gør. Når den kun svarer over `http://`, advarer appen om, at adgangskoden rejser ukrypteret. Nye backups krypteres, før de forlader telefonen, uanset hvad.

### Hvad beskæring beholder

Google Drive og iCloud Drive er lager, du ikke kan gennemse i appen, så en backup om dagen ville få dem til at vokse uden ende. Efter hver kørsel beholder de, og sletter resten:

- de nyeste {{fact backup.keepNewest}} kopier;
- den nyeste kopi fra hver af de {{fact backup.keepWeeks}} seneste uger, der har en, hvor ugerne starter om mandagen;
- den nyeste kopi fra hver af de {{fact backup.keepMonths}} seneste måneder, der har en.

Den tæller uger og måneder, der har en kopi, ikke kalenderuger, så et langt hul ikke koster dig kopierne på hver side af det. Den kopi, der lige er skrevet, slettes aldrig, og en kørsel, hvis egen kopi ikke står i fortegnelsen, sletter ingenting. Mapper og WebDAV vokser, til du rydder op.

### Ældre almindelige kopier

Den forrige udgivelse skrev ukrypterede zips. Veloq sletter dem ikke for dig, fordi intet på telefonen beviser, hvilke zips den skrev. De bliver på destinationen, læsbare for enhver med adgang til det sted, til du sletter dem. Åbn backuphistorikken, vælg en almindelig kopi og slet den. Hvor historikken ikke tilbyder sletning, fjerner du filen i destinationens egen app. Almindelige zips læses stadig: en gendannelse tager `.sealed`, `.zip`, den gamle `.veloq`-indstillingsfil og den gamle `.veloqdb`-databasekopi.

## Sundhedsdata

Før en forseglet kopi, der rummer data fra Health Connect eller Apple Health, går nogen steder hen, spørger appen én gang for hver af de to og sender intet, før du er enig.
