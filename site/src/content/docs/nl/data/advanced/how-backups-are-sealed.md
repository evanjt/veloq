---
title: Hoe back-ups worden verzegeld
description: Waaruit een verzegeld back-upbestand bestaat, welke sleutels het openen, wanneer een kopie wordt geschreven en hoe lang elke bestemming oude kopieën bewaart.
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

Een back-up wordt verzegeld voordat hij de telefoon verlaat. Deze pagina zegt wat dat inhoudt, zodat je het kunt beoordelen, en wat Veloq met de kopieën doet.

Je zet back-ups aan, kiest waar ze heen gaan en bewaart de herstelsleutel onder **{{label backup.title}}**, dat je bereikt via Instellingen onder {{label settings.groupKeeps}}.

{{walk settings-backup}}

## Twee sleutels, één datasleutel

Elke back-up wordt versleuteld met een willekeurige **datasleutel**, eenmalig gemaakt voor je bibliotheek. De datasleutel wordt nooit onbeschermd bewaard. Hij wordt ingepakt bewaard, dat wil zeggen versleuteld onder een andere sleutel, en een back-up kan twee wraps bevatten:

| Wrap | Geopend door | Gemaakt met |
|---|---|---|
| Herstel | De herstelsleutel die je typte of plakte | Argon2id, dan AES-256-GCM |
| Platform | Een willekeurige sleutel die het eigen account van je telefoon voor je bewaart | HKDF-SHA256, dan AES-256-GCM |

De platformsleutel staat in de iCloud-sleutelhanger op een iPhone, en in Google Block Store op Android waar end-to-end versleutelde back-up beschikbaar is. Hij bestaat zodat een herstel op een nieuwe telefoon die bij hetzelfde account is ingelogd geen typwerk nodig heeft. Veloq probeert hem eerst stil en vraagt om de herstelsleutel als hij het bestand niet opent. Op een computer kan hij niet worden gebruikt, alleen de herstelsleutel kan dat.

Je herstelsleutel wijzigen maakt een geheel nieuwe datasleutel, dus de oude herstelsleutel opent vanaf dan niets meer dat is verzegeld. Alles wordt opnieuw versleuteld onder de nieuwe sleutel en opnieuw naar elke bestemming gestuurd. Een bestand dat onder de oude sleutel is gemaakt heeft nog steeds de oude sleutel nodig.

### De herstelsleutel

Hij bestaat uit 16 willekeurige bytes, getoond als 26 letters en cijfers (A tot Z en 2 tot 7) in groepen van vier met een laatste groep van twee. Als je hem terugtypt worden spaties, koppeltekens en hoofdletters genegeerd. Hij wordt getoond nadat het eigen slot van je telefoon bevestigt dat jij het bent, met Face ID, Touch ID, een vingerafdruk of de pincode van de telefoon, waar de telefoon een slot heeft, en **{{label backup.recoveryKeyChange}}** maakt een nieuwe.

Er wordt geen back-up geschreven of verstuurd tot de sleutel is bewaard, dus een back-up wordt nooit verzegeld onder een sleutel die je niet zou kunnen terughalen. Een telefoon met automatische back-up aan en zonder bewaarde sleutel toont **{{label backup.pausedForKey}}** tot je hem bewaart.

| Je hebt | Uitkomst |
|---|---|
| De herstelsleutel en een back-up | Herstelt op elke telefoon, of opent op een computer |
| Een oude telefoon die nog werkt | Wijzig de herstelsleutel daar en maak opnieuw een back-up |
| Geen herstelsleutel | Kan niet worden geopend met de herstelwrap. Niemand heeft een reserve |

Of een herstel zonder de herstelsleutel opent via de platformsleutel is voor deze pagina niet op apparaten geprobeerd, en het wordt hier niet beloofd.

## Het bestand

Een verzegeld bestand is zo opgebouwd:

| Onderdeel | Grootte | Bevat |
|---|---|---|
| Magic | 8 bytes | De letters `VQSEALED` |
| Formaatversie | 2 bytes | 1 |
| Headerlengte | 4 bytes | Little-endian, tot 64 KiB |
| Header | zo lang als hij zegt | JSON: het soort, de instellingen voor sleutelafleiding, de versleuteling, de sleutel-id, de wraps en de nonce en codering van de payload |
| Body | de rest | De payload, versleuteld met AES-256-GCM |

De hele header wordt samen met de body geauthenticeerd, dus als je een veld ervan verandert faalt het bestand voordat er een byte is gelezen. De sleutelafleiding vraagt {{fact seal.memoryMiB}} MiB geheugen, {{fact seal.passes}} passes en {{fact seal.lanes}} lane. Een lezer weigert een header die meer vraagt dan {{fact seal.mostMemoryMiB}} MiB, {{fact seal.mostPasses}} passes of {{fact seal.mostLanes}} lanes, want de header wordt gelezen voordat er iets in is gecontroleerd. [Bestanden die Veloq leest en schrijft](../file-formats/) heeft de indeling, byte voor byte, van wat de body bevat.

### Vijf soorten bestand

| Soort | Bevat | Draagt de wraps |
|---|---|---|
| Record | Je namen, secties en instellingen | Ja |
| Maand aan activiteiten | Eén kalendermaand aan activiteiten | Nee |
| Lijst met maanden | Welke maanden een bestemming bevat | Nee |
| Welzijn | Rijen voor slaap, rusthartslag, HRV en gewicht, en je naam, geslacht en geboortedatum | Nee |
| Activiteit | Krachttrainingen die je opnam | Nee |

Alleen het record draagt de wraps. De andere vier zijn versleuteld met dezelfde datasleutel en noemen hem bij zijn id, dus een bestemming bevat één kopie van de wraps en niet een per bestand. Het gevolg is dat het record naast de activiteiten moet staan: een maand aan activiteiten alleen kan niet worden geopend.

De namen volgen hetzelfde patroon. Het record heet `veloq-backup-YYYY-MM-DD-HHMMSS.sealed`. De andere dragen de sleutel-id, geschreven in kleine letters en cijfers: `veloq-pack-<key id>-YYYY-MM.sealed` voor een maand, `veloq-packs-<key id>.manifest.sealed` voor de lijst, `veloq-wellness-<key id>.sealed` en `veloq-activity-<key id>.sealed`.

## Wat een back-up bevat

Je kiest drie bereiken onder **{{label backup.sectionDestinations}}**, bij **{{label backup.sectionWhat}}**:

| Bereik | Bevat | Op Android | Op iPhone |
|---|---|---|---|
| {{label backup.scopeMetadata}} | Sectienamen en bewerkingen, instellingen | Altijd | Altijd |
| {{label backup.scopeActivity}} | Activiteitsbestanden, streams en de cijfers die eruit zijn berekend | Aan | Uit, behalve waar de telefoon al activiteiten verstuurde |
| {{label backup.scopeWellness}} | Slaap, rusthartslag, HRV, gewicht | Aan | Uit |

Dat zijn de standaardwaarden voordat je kiest. Nooit in een back-up zitten: inloggegevens en sleutels, de Garmin-keuzes, de uploadtoestemming, hoe ver elke gezondheidsbron is gelezen, de stand van Wat is nieuw en van de steunkaart, het tijdstip van de laatste synchronisatie en de coördinaten van je exportthuis. De back-up zegt alleen dat een thuis is ingesteld en wat de straal is, dus na een herstel stel je het thuis opnieuw in.

## Wanneer een kopie wordt geschreven

- Na een synchronisatie en als de app naar de achtergrond gaat, hooguit eens per 24 uur.
- Bij het openen van de app, als automatische back-up aanstaat en de laatste kopie meer dan 7 dagen oud is, of als er nog een kopie verschuldigd is.
- Bij het opnieuw verbinden, alleen om een kopie te sturen die nog verschuldigd is.
- Als je **{{label backup.autoBackup}}** aanzet, meteen.

Er is geen nachtelijk schema: de app moet open zijn geweest. Elke recordkopie wordt daarna teruggelezen van de bestemming en op grootte en SHA-256 vergeleken met wat is verstuurd, en een kopie die afwijkt telt niet als back-up en wordt opnieuw gestuurd. Een maand aan activiteiten wordt met een eigen controle verstuurd. Een bestemming die faalde wordt vanzelf opnieuw geprobeerd.

## Waar kopieën heen gaan

Elke run schrijft het record ook op de telefoon zelf, ter vervanging van het vorige. De eigen apparaatback-up van een iPhone draagt dat bestand mee, dus een telefoon die ermee is ingesteld vindt het. De eigen back-up van Android staat uit voor Veloq en draagt niets mee.

| Bestemming | Bevat | Oude kopieën |
|---|---|---|
| Een map | Alle gekozen bereiken, behalve een map in iCloud Drive, die alleen namen, secties en instellingen neemt | Bewaard |
| Google Drive (Android) | Alle gekozen bereiken, in een verborgen map die alleen Veloq kan openen | Opgeschoond |
| iCloud Drive (iPhone) | Alleen namen, secties en instellingen | Opgeschoond |
| WebDAV, zoals Nextcloud | Alle gekozen bereiken, in een map die Veloq heet | Bewaard |

iCloud Drive neemt alleen namen, secties en instellingen. Activiteitsgegevens of welzijn aanzetten op een iPhone stopt iCloud-back-ups, na een waarschuwing.

Een WebDAV-adres mag op elke host met `http://` beginnen. De app vraagt de server eerst of hij over `https://` antwoordt en schakelt over naar dat adres als dat zo is. Antwoordt hij alleen over `http://`, dan waarschuwt de app dat het wachtwoord onversleuteld reist. Nieuwe back-ups worden hoe dan ook versleuteld voordat ze de telefoon verlaten.

### Wat het opschonen bewaart

Google Drive en iCloud Drive zijn opslag die je niet in de app kunt doorbladeren, dus een back-up per dag zou ze eindeloos laten groeien. Na elke run houden ze dit en verwijderen ze de rest:

- de nieuwste {{fact backup.keepNewest}} kopieën;
- de nieuwste kopie van elk van de {{fact backup.keepWeeks}} meest recente weken die er een hebben, waarbij weken op maandag beginnen;
- de nieuwste kopie van elk van de {{fact backup.keepMonths}} meest recente maanden die er een hebben.

Het telt weken en maanden die een kopie bevatten, geen kalenderweken, dus een lange pauze kost je de kopieën aan weerszijden niet. De kopie die net is geschreven wordt nooit verwijderd, en een run waarvan de eigen kopie niet in de lijst staat verwijdert niets. Mappen en WebDAV groeien tot je opruimt.

### Oudere gewone kopieën

De vorige release schreef onversleutelde zips. Veloq verwijdert ze niet voor je, want niets op de telefoon bewijst welke zips hij schreef. Ze blijven op de bestemming staan, leesbaar voor iedereen met toegang tot die plek, tot je ze verwijdert. Open de back-upgeschiedenis, kies een gewone kopie en verwijder hem. Biedt de geschiedenis geen verwijderoptie, verwijder het bestand dan in de eigen app van de bestemming. Gewone zips worden nog steeds gelezen: een herstel accepteert `.sealed`, `.zip`, het oude instellingenbestand `.veloq` en de oude databasekopie `.veloqdb`.

## Gezondheidsgegevens

Voordat een verzegelde kopie met Health Connect- of Apple Gezondheid-gegevens ergens heen gaat, vraagt de app eenmalig om elk van de twee, en hij verstuurt niets tot je akkoord gaat.
