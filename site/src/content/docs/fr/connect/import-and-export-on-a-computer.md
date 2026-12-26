---
title: Importer et exporter sur un ordinateur
description: Dépose un dossier d'anciennes activités sur la page, ou sors toute la bibliothèque, le téléphone faisant le travail et toi confirmant.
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

La page peut mettre des fichiers dans ta bibliothèque et en sortir la bibliothèque. Le téléphone s'occupe du stockage et de l'écriture. La page est l'endroit où tu choisis et surveilles.

Garde Veloq ouvert et au premier plan sur le téléphone pendant toute la durée de l'un comme de l'autre. Un transfert est une écriture, et le téléphone refuse les écritures quand il est verrouillé ou en arrière-plan.

## Importer

Ouvre **Bibliothèque**, puis **Importer**, ou dépose des fichiers n'importe où sur la page.

{{walk connect-import}}

La page accepte les fichiers FIT, GPX et TCX, des dossiers qui en contiennent, et les mêmes archives et fichiers compressés que le téléphone ouvre (ZIP, 7z, TAR, gzip, bzip2, xz et Zstandard), y compris un export d'un autre service. On cherche dans un dossier les fichiers d'activités qu'il contient, et les listes CSV et JSON qu'un export garde à côté de ses activités les accompagnent, de sorte que chaque activité garde le nom que l'export lui avait donné. Un export de bibliothèque Veloq est restauré en entier. Il remplace les réglages et les noms sur le téléphone, donc la liaison a besoin du droit de modifier en plus du droit d'importer, et la restauration est listée comme une seule modification sous l'ordinateur.

1. Dépose les fichiers. Ils se mettent en file, et rien n'est encore envoyé.
2. Appuie sur **Démarrer**. La page vérifie quels fichiers le téléphone a déjà et n'envoie que le reste.
3. Le téléphone les analyse et montre ce qu'il a trouvé : des activités nouvelles, d'autres qui complètent une activité que tu as, d'autres déjà présentes, des fichiers sans activité, et des fichiers illisibles. Un fichier que le dépôt contient deux fois est compté une fois, et sa seconde copie est comptée comme une copie, jamais comme déjà présente.
4. Lis l'aperçu. Appuie sur **Importer** pour les enregistrer, ou pars et rien n'est enregistré.
5. Le résultat liste chaque fichier comme enregistré, enregistré à côté d'un doublon possible, fichier sans activité, ou échoué avec la raison donnée par le téléphone. Les fichiers de suivi quotidien et de sommeil d'une montre ne contiennent pas d'activité, ils ne sont donc jamais comptés comme des échecs. **Ouvrir les activités ajoutées** t'y amène.

Si la liaison coupe en cours de route, le transfert reprend là où il s'est arrêté. Un import resté à moitié envoyé est abandonné au bout d'un jour.

### Quand la page dit qu'elle ne peut pas importer

Un navigateur lié sans le droit d'import affiche **{{label connectPage.import.noRightTitle}}**, et un dépôt ne fait rien.

{{walk connect-import-no-right}}

Les droits sont donnés sur le téléphone quand le navigateur se lie : lie-le donc à nouveau et autorise les imports. Voir [lier un ordinateur](../linking-a-computer/).

### Ce qui n'entre pas ici

Une sauvegarde Veloq scellée restaure une bibliothèque entière : elle s'ouvre donc sur le téléphone dans Sauvegarde et restauration, jamais ici. Une séance de renforcement arrive à part, comme séance enregistrée ou séance terminée.

## Exporter

Ouvre **Bibliothèque**, puis **Exporter**.

{{walk connect-export}}

Choisis une forme :

| Forme | Ce qu'elle contient |
|---|---|
| **{{label connectPage.export.encrypted}}** | Les mêmes objets scellés qu'une sauvegarde. Elle a besoin de ta clé de récupération pour s'ouvrir. |
| **{{label connectPage.export.decrypted}}** | `library.json`, `record.json`, des tableaux, et un dossier par activité avec ses données, son fichier FIT et l'original. |
| **{{label connectPage.export.gpx}}** | Un fichier GPX par activité qui a un tracé. |
| **{{label connectPage.export.fit}}** | Un fichier FIT par activité qui a des échantillons de données. |
| **{{label connectPage.export.table}}** | Une ligne par activité, en CSV. |

Choisis une période et des sports, ou arrive depuis une sélection sur Activités pour exporter seulement celles-là. La page montre la taille estimée. Appuie sur **{{label connectPage.export.build}}** et choisis où enregistrer.

Les fichiers GPX et FIT omettent la partie de chaque tracé proche du domicile, comme réglé sur le téléphone. L'archive ouverte ne le fait pas : elle contient tes tracés non raccourcis et l'emplacement de ton domicile, alors garde ce fichier privé. Le [thème sauvegarde](../../backup-and-privacy/leaving-home-out/) explique comment régler le rayon.

### Des limites à connaître

Un export fait au plus {{fact import.exportMaxGiB}} GiB. Une bibliothèque plus grande est construite puis refusée : exporte-la donc par période et assemble les morceaux toi-même. Le téléphone fait un seul export à la fois pour chaque appareil lié, et refuse quand son propre stockage est presque plein.

Là où le navigateur peut enregistrer directement sur le disque, l'archive y est diffusée en continu. Dans les autres, elle est d'abord tenue en mémoire, où une grande bibliothèque peut ne pas tenir.
