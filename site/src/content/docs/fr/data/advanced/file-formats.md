---
title: Les fichiers que Veloq lit et écrit
description: La structure d'un export de bibliothèque, comment Veloq distingue une archive d'une autre, ce que contient un export GPX ou FIT, et quels fichiers de sauvegarde une restauration accepte.
sidebar:
  order: 2
translatedFrom: ba6856ba2214bb69ed896aba5467a3c789cb74c9
claims:
  - says: A library export comes in two forms, open files that any unzip tool reads and sealed objects that need the recovery key.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/library/export.rs#LibraryExportForm
  - says: An archive is told apart by its listing and never by its name, with library.json meaning decrypted and a .sealed entry meaning encrypted.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/archive_import.rs#ArchiveForm
  - says: An activity is stored under the key it was packed with, so importing an archive again stores nothing.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/seal/ride_bytes.rs#store_packed_ride
  - says: A decrypted export lists its entries as library.json, record.json, tables, and a folder for each activity with streams.bin, a rebuilt FIT file and the kept originals.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/library/export.rs#SEALED_RECORD_ENTRY
  - says: The identity and device tables are left out of an export, so the link's private key is never in the file.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/library/export.rs#LIBRARY_EXPORT_FORMAT
  - says: A single GPX file is GPX 1.1 with latitude and longitude to six places, and the start time only in the metadata.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/export.rs#generate_gpx
  - says: A single FIT file is the original with only the messages that describe the activity, and the serial number and sensor numbers blanked, unless the home trim cut the track, and then it is rebuilt from what is stored.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/export.rs#kept_fit_original_with_source
  - says: The export sheet's FIT line says whether the file is the kept original or one rebuilt from stored rows, and a kept original holds no edits made in Veloq.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/export.rs#fit_source_of
  - says: A FIT course made from a route or a section holds a Start and a Finish point.
    proof: modules/veloqrs/rust/veloqrs/src/fit/course.rs
  - says: The bulk forms the engine can write are encrypted, decrypted, a zip of GPX files, a zip of FIT files and one table of activities.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/library/export.rs#LibraryExportForm
  - says: The app restores .sealed, .zip, .veloq and .veloqdb files, told apart by their first bytes.
    proof: src/features/settings/lib/backup/backupFileKind.ts#SIGNATURES
---

Cette page est une référence. Elle liste ce que contient chaque fichier que fait Veloq, pour que toi ou un script puissiez en ouvrir un sans l'app. La façon dont les fichiers scellés sont chiffrés est décrite dans [Comment les sauvegardes sont scellées](../how-backups-are-sealed/).

## Un export de bibliothèque

Tu en fais un sous **{{label backup.title}}**, dans **{{label backup.sectionExport}}**, avec **{{label backup.exportBackup}}**. Il te demande l'une de deux formes :

- **{{label backup.exportEncrypted}}**, la forme à garder : les mêmes objets scellés que ceux d'une destination de sauvegarde, dans un seul zip. Il s'ouvre dans Veloq sur un autre téléphone, ou avec la clé de récupération sur un ordinateur.
- **{{label backup.exportDecrypted}}** : des fichiers ouverts. Quiconque détient le zip peut lire tes entraînements.

Les activités ne sont pas rognées par le réglage du domicile, dans l'une ou l'autre forme, et le `library.json` d'un export déchiffré l'indique quand le réglage est actif. Chaque activité de la bibliothèque est listée, y compris celles venues de Health Connect ou d'Apple Santé, sauf si l'export a été restreint par date ou par sport.

### Déchiffré

```text
library.json                       l'index : format, version du schéma, options et activités
record.json                        noms, sections et réglages, tels qu'une sauvegarde les écrit
tables/<name>.jsonl                une table de toute la bibliothèque, une ligne JSON par ligne
tables/<name>.bin                  les colonnes binaires de cette table
rides/<key>/streams.bin            les flux enregistrés de l'activité
rides/<key>/activity.fit           un fichier FIT reconstruit à partir d'eux, pour une activité qui a des échantillons
rides/<key>/original.<ext>         le fichier tel qu'il a été importé ou téléchargé : fit, gpx ou tcx
rides/<key>/original-<n>.<ext>     d'autres fichiers conservés pour la même activité, numérotés à partir de 1
rides/<key>/tables/<name>.jsonl    longueurs de natation, séries de musculation et similaires
```

L'index est la dernière entrée écrite, il liste donc ce que contient l'archive. Une activité sans échantillons n'a pas de fichier FIT. Les tables dérivées, d'identité ou d'appareils sont exclues, de sorte que la clé privée d'un ordinateur lié ne se trouve jamais dans le fichier. Quelle table va où se lit dans la déclaration des tables du moteur et n'est pas listé ici.

### Chiffré

Un zip d'entrées stockées, non compressées. Il contient le record scellé, un fichier scellé pour chaque mois d'activités, la liste scellée des mois, et les fichiers de bien-être et d'activité. Il n'a pas de `library.json`, rien n'y est lisible, et il faut la clé de récupération pour le produire.

### Comment Veloq les distingue

Veloq lit le contenu du zip et jamais son nom :

| Le contenu a | C'est |
|---|---|
| `library.json` | Un export de bibliothèque déchiffré |
| Une entrée finissant par `.sealed` | Un export de bibliothèque chiffré |
| Une seule entrée, `record.json` | Une sauvegarde de record |
| Un seul fichier commençant par `VQSEALED` qui n'est pas un zip | Un record scellé |
| Tout le reste | Des enregistrements, lus par l'import de fichiers |

Une activité est stockée sous la clé avec laquelle elle a été exportée, donc importer deux fois la même archive ne stocke rien la deuxième fois. Un fichier qui contient des lignes que personne n'a déclarées n'écrit rien : seules les tables que le moteur nomme sont relues.

## Une activité, un parcours ou une section

Chaque page a un export. Une activité donne du GPX et du FIT, un parcours ou une section donne du GPX et un parcours FIT. Une séance de musculation donne aussi du JSON et du CSV.

- **GPX** est du GPX 1.1. La latitude et la longitude ont six décimales et l'altitude est écrite là où elle est connue. Les points n'ont pas d'heure propre. Le début de l'activité est dans les métadonnées du fichier, et l'heure de l'export dans sa description.
- **FIT** d'une activité est le fichier d'origine quand Veloq en détient un qui a passé sa vérification et que le rognage du domicile n'a pas coupé la trace, avec les messages qui te décrivent, toi ou ta montre, retirés : profil utilisateur, zones et réglages. Les numéros de série et de capteurs sont effacés. Les enregistrements, tours, sessions et champs développeur restent tels qu'écrits. Sinon, il est reconstruit à partir des lignes stockées. L'original conservé, avec tous ses messages, se trouve dans les exports de bibliothèque déchiffrés et chiffrés.

Un original conservé ne contient pas les modifications que tu fais dans Veloq, comme un nouveau nom ou un autre sport. La ligne FIT de la feuille d'export dit quel fichier tu vas obtenir, avant que tu partages.
- Un **parcours FIT** d'un parcours ou d'une section contient le tracé, avec un point de Départ et un point d'Arrivée.

Sur iPhone, le fichier va dans la feuille de partage. Sur Android, tu choisis Partager ou Enregistrer sur l'appareil.

## Fichiers de sauvegarde qu'une restauration accepte

| Extension | Ce que c'est | Reconnu à ses premiers octets |
|---|---|---|
| `.sealed` | Un record scellé, la sauvegarde actuelle | Les lettres `VQSEALED` |
| `.zip` | Une sauvegarde de record en clair de la version précédente, toujours lue | Un en-tête zip |
| `.veloq` | La plus ancienne sauvegarde, un fichier de réglages JSON | Un `{` |
| `.veloqdb` | Une copie de la base de données, convertie à la restauration | L'en-tête SQLite |

Un fichier restauré seul apporte les noms, les sections et les réglages. Les activités viennent des fichiers à côté, donc configure la destination d'où il vient sous **{{label backup.sectionDestinations}}**, puis restaure-le via **{{label backup.history}}**, pour les retrouver.

Un fichier `.veloqdb` est une copie de la base de données, et ses activités ne font pas partie de la restauration. Avec intervals.icu connecté, elles se téléchargent de nouveau depuis lui, alors garde le fichier jusqu'à leur retour. Sans intervals.icu, elles ne sont pas importées du tout, et la restauration le dit.

## Fichiers en masse via un lien

Le moteur peut aussi écrire un zip d'un fichier GPX par activité, un zip d'un fichier FIT par activité, et un CSV avec une ligne par activité. La feuille d'export de l'app propose les deux formes ci-dessus et aucune de celles-ci. Les zips GPX et FIT appliquent le rognage du domicile comme le fait un export unique.
