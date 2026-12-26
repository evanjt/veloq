---
title: Ouvrir une sauvegarde sur un ordinateur
description: Lire une sauvegarde scellée ou un export chiffré avec la clé de récupération et sans téléphone, grâce à la commande veloq-unseal.
draft: true
sidebar:
  order: 2
translatedFrom: 53e54d28e1d5098b1f66897a648e3f6cf76411be
claims:
  - says: veloq-unseal takes a backup folder, an encrypted export zip or one sealed file, and a folder to write to.
    proof: modules/veloqrs/rust/veloq-unseal/src/main.rs#USAGE
  - says: The recovery key is read from the VELOQ_RECOVERY_KEY variable, from a key file, or from a prompt, and never from the command line.
    proof: modules/veloqrs/rust/veloq-unseal/src/main.rs#read_key
  - says: It writes one FIT file for each activity, a record.json, an activity.json where there are recorded strength sessions and a wellness.json where the backup holds wellness rows.
    proof: modules/veloqrs/rust/veloq-unseal/src/carrier.rs#Report
  - says: The record has to sit beside the packs, because the recovery key's wrap is kept in it.
    proof: modules/veloqrs/rust/veloq-unseal/src/carrier.rs#NoRecord
  - says: An activity a pack holds only as the engine's own rows has no FIT file and is named at the end.
    proof: modules/veloqrs/rust/veloq-unseal/src/main.rs#rides_without_fit
  - says: The command exits 0 when nothing went wrong, 1 on a problem and 2 when it was used wrongly or no key was given.
    proof: modules/veloqrs/rust/veloq-unseal/src/main.rs#ExitCode
  - says: Each release lists the SHA-256 digest of every file it attaches in SHA256SUMS.
    proof: .github/workflows/release.yml#SHA256SUMS
---

Tu n'as besoin ni de Veloq ni d'un téléphone pour lire une sauvegarde scellée. Il te faut les fichiers et la clé de récupération. `veloq-unseal` est une petite commande qui les ouvre et écrit tes activités en fichiers FIT, que la plupart des logiciels d'entraînement lisent.

Elle lit ce que contient une destination, donc commence par mettre les fichiers sur l'ordinateur : le dossier **Veloq** d'un serveur WebDAV, le dossier où Veloq a écrit, ou un export chiffré fait sous **{{label backup.sectionExport}}**. Une sauvegarde Google Drive vit dans un dossier caché que seul Veloq peut ouvrir, alors pour celle-ci, fais plutôt un export chiffré. [Comment les sauvegardes sont scellées](../how-backups-are-sealed/) dit ce qu'est chaque fichier.

## Vérifier le téléchargement

Chaque version liste l'empreinte SHA-256 de chaque fichier qu'elle joint dans `SHA256SUMS`. Dans le dossier de téléchargement, vérifie les fichiers que tu as avec :

```text
sha256sum --ignore-missing -c SHA256SUMS
```

Une ligne qui finit par `OK` correspond au fichier avec lequel la version a été construite. `FAILED` signifie que le fichier a été modifié ou abîmé après la publication de la version, alors télécharge-le de nouveau avant d'ouvrir une sauvegarde avec.

## Le lancer

```text
veloq-unseal [--key-file FILE] INPUT OUTPUT_DIR
```

`INPUT` est un dossier de sauvegarde, un zip d'export chiffré ou un seul fichier scellé, et `OUTPUT_DIR` est créé s'il n'existe pas. La clé de récupération est lue dans la variable `VELOQ_RECOVERY_KEY`, dans le fichier nommé par `--key-file`, ou à l'invite. Elle n'est jamais prise sur la ligne de commande, où la liste des processus et l'historique du shell la garderaient. Les espaces, les tirets et la casse de la clé n'ont pas d'importance.

```text
export VELOQ_RECOVERY_KEY='ABCD EFGH IJKL MNOP QRST UVWX YZ'
veloq-unseal ~/Downloads/veloq-export-2026-12-18.sealed.zip ~/veloq-out
```

La clé ci-dessus est un exemple et n'ouvre rien.

## Ce qui en sort

- Un fichier par activité, tel que la sauvegarde le contient : l'original, sous sa propre extension (`.fit`, `.gpx`, `.tcx` ou `.health.json`). Une activité sans original reçoit un fichier FIT reconstruit à partir des lignes stockées. Un autre fichier gardé à côté d'un original sort sous la forme `<activity key>-<n>.<extension>`.
- `record.json` : les noms de tes sections, leurs modifications et tes réglages, lus dans le record le plus récent du dossier. Un dossier garde tous les records, donc l'outil nomme celui qu'il a lu et combien d'anciens il a laissés de côté. Un record sous un autre identifiant de clé de la même clé de récupération, comme en laisse une restauration sur un nouveau téléphone, est écrit dans un dossier à part nommé d'après cet identifiant.
- `activity.json`, quand des séances de musculation que tu as enregistrées sont dans la sauvegarde.
- `wellness.json`, quand des lignes de bien-être sont dans la sauvegarde.

Une activité que les packs ne contiennent que sous forme de lignes propres à Veloq n'a ni original ni fichier FIT, donc rien n'est écrit pour elle, et la commande les liste à la fin. Tout ce qui est refusé, manquant ou contredit par la liste des mois est affiché comme un problème, et la commande se termine avec le code 1.

## Quand elle s'arrête

| Elle dit | Ça veut dire |
|---|---|
| No sealed record was found | Le dossier contient des packs mais pas le record. Le record porte l'enveloppe de la clé, il doit donc être à côté d'eux |
| The recovery key does not open the sealed record | La clé est mauvaise, ou elle appartient à une autre bibliothèque. Une sauvegarde faite avant que tu changes la clé demande l'ancienne |
| Holds no sealed objects | L'entrée ne contient aucun fichier scellé |

Les codes de sortie sont 0 pour une exécution propre, 1 pour un problème, et 2 pour un mauvais usage ou une clé absente.
