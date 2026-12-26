---
title: Import og eksport på en computer
description: Slip en mappe med gamle aktiviteter på siden, eller tag hele biblioteket ud, mens telefonen gør arbejdet, og du bekræfter.
sidebar:
  order: 4
translatedFrom: 862b802f6f46dc1721a68d8ff9ede853f85f5cda
claims:
  - says: Importing needs the import right, and a browser linked without it says so and does nothing on a drop.
    proof: src/i18n/locales/en-GB.json#noRightTitle
  - says: The page reads FIT, GPX and TCX files, folders of them, and every archive and compressed file the phone's import opens, and sends an export's CSV and JSON index files with the activities in its folder.
    proof: web/connect/importFiles.ts
  - says: A whole-library export dropped on the page is restored as one, as it is when picked on the phone.
    proof: modules/veloqrs/rust/veloqrs/src/remote/import.rs#commit
  - says: The phone scans what was sent and shows a preview, and nothing is stored until the athlete confirms.
    proof: src/i18n/locales/en-GB.json#beforeStartBody
  - says: A transfer that breaks resumes where it stopped.
    proof: web/connect/upload.ts
  - says: A half-sent import is dropped after a day, and the phone keeps room free for itself.
    proof: modules/veloqrs/rust/veloqrs/src/remote/import.rs#STALE_AFTER
  - says: An archive over the size cap is built and then refused, so a big library is exported in parts.
    proof: modules/veloqrs/rust/veloqrs/src/remote/import.rs#MAX_BYTES
  - says: A sealed Veloq backup is not imported here; it is opened on the phone.
    proof: src/i18n/locales/en-GB.json#sealed
  - says: The open archive is not trimmed near home, and GPX and FIT files are trimmed as set on the phone.
    proof: web/connect/exportArchive.ts
  - says: The phone builds one export at a time for each device.
    proof: modules/veloqrs/rust/veloqrs/src/remote/export.rs
---

Siden kan lægge filer ind i dit bibliotek og tage biblioteket ud. Telefonen gemmer og skriver. Siden er det sted, hvor du vælger og følger med.

Hold Veloq åben og forrest på telefonen under hele forløbet. En overførsel er en skrivning, og telefonen afviser skrivninger, mens den er låst eller i baggrunden.

## Import

Åbn **Bibliotek** og derefter **Importér**, eller slip filer et vilkårligt sted på siden.

{{walk connect-import}}

Siden tager FIT-, GPX- og TCX-filer, mapper med dem og de samme arkiver og komprimerede filer, som telefonen åbner (ZIP, 7z, TAR, gzip, bzip2, xz og Zstandard), også en eksport fra en anden tjeneste. En mappe gennemsøges for aktivitetsfiler, og de CSV- og JSON-lister, en eksport gemmer ved siden af sine aktiviteter, følger med, så hver aktivitet beholder det navn, eksporten gav den. Et Veloq-biblioteksudtræk gendannes helt, hvilket erstatter indstillinger og navne på telefonen, så linket har brug for redigeringsretten ud over importretten, og gendannelsen vises som én ændring under computeren.

1. Slip filerne. De sættes i kø, og intet sendes endnu.
2. Tryk på **Start**. Siden tjekker, hvilke filer telefonen allerede har, og sender kun resten.
3. Telefonen scanner dem og viser, hvad den fandt: nye aktiviteter, aktiviteter, der føjer til en aktivitet, du har, aktiviteter, der allerede er der, filer uden aktivitet i og filer, der ikke kunne læses. En fil, som slippet indeholder to gange, tælles én gang, og dens anden kopi tælles som en kopi, aldrig som allerede der.
4. Læs forhåndsvisningen. Tryk på **Importér** for at gemme dem, eller gå, så gemmes intet.
5. Resultatet viser hver fil som gemt, gemt ved siden af en mulig dublet, en fil uden aktivitet eller mislykket med telefonens begrundelse. Et urs overvågnings- og søvnfiler har ingen aktivitet i sig, så de tælles aldrig som fejl. **Åbn de tilføjede aktiviteter** fører dig til dem.

Hvis linket falder fra undervejs, genoptages det, hvor det slap. En import, der er efterladt halvt sendt, droppes efter en dag.

### Når siden siger, at den ikke kan importere

En browser, der er forbundet uden importretten, siger **{{label connectPage.import.noRightTitle}}**, og et slip gør ingenting.

{{walk connect-import-no-right}}

Rettigheder gives på telefonen, når browseren forbindes, så forbind den igen og tillad import. Se [forbind en computer](../linking-a-computer/).

### Hvad der ikke kan komme ind her

En forseglet Veloq-backup gendanner et helt bibliotek, så den åbnes på telefonen under Backup og gendannelse, aldrig her. Et styrketræningspas kommer ind for sig, som et gemt træningspas eller et afsluttet pas.

## Eksport

Åbn **Bibliotek** og derefter **Eksportér**.

{{walk connect-export}}

Vælg en form:

| Form | Hvad den rummer |
|---|---|
| **{{label connectPage.export.encrypted}}** | De samme forseglede objekter som en backup. Den kræver din gendannelsesnøgle for at blive åbnet. |
| **{{label connectPage.export.decrypted}}** | `library.json`, `record.json`, tabeller og en mappe for hver aktivitet med dens data, FIT-fil og originalen. |
| **{{label connectPage.export.gpx}}** | Én GPX-fil for hver aktivitet, der har et spor. |
| **{{label connectPage.export.fit}}** | Én FIT-fil for hver aktivitet, der har datamålinger. |
| **{{label connectPage.export.table}}** | Én række for hver aktivitet, som en CSV. |

Vælg en periode og sportsgrene, eller kom fra et valg på Aktiviteter for at eksportere netop dem. Siden viser den anslåede størrelse. Tryk på **{{label connectPage.export.build}}** og vælg, hvor du vil gemme.

GPX- og FIT-filer udelader den del af hvert spor, der er nær hjem, som sat på telefonen. Det åbne arkiv gør ikke det: det rummer dine spor utrimmede og din hjemmeplacering, så hold den fil privat. [Backupemnet](../../backup-and-privacy/leaving-home-out/) fortæller, hvordan du sætter radius.

### Grænser, der er værd at kende

En eksport er højst {{fact import.exportMaxGiB}} GiB. Et større bibliotek bygges og afvises derefter, så eksportér det efter periode og sæt stykkerne sammen selv. Telefonen laver én eksport ad gangen for hver forbundet enhed og afviser, når dens eget lager næsten er fyldt.

Hvor browseren kan gemme direkte på disken, streames arkivet dertil. I andre holdes det først i hukommelsen, som et stort bibliotek måske ikke kan være i.
