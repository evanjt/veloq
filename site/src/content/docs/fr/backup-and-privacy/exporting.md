---
title: Exporter tes données
description: Sortir ta bibliothèque en un seul fichier, chiffré ou ouvert, et ce que chacun contient.
sidebar:
  order: 5
translatedFrom: 0642d804b6543b8aa953c75b430147963448a07c
claims:
  - says: Export saves everything as a .zip, either encrypted or decrypted.
    proof: src/features/settings/components/ExportFormSheet.tsx
  - says: An encrypted export opens in Veloq on another phone, or on a computer with the recovery key.
    proof: src/i18n/locales/en-GB.json#exportEncryptedDetail
  - says: A decrypted export holds activities as open FIT files and the record as readable JSON, untrimmed, with the home location.
    proof: src/i18n/locales/en-GB.json#decryptedWarning
  - says: The export sheet opens whether or not the recovery key is saved. Until the key is saved it offers the decrypted export only, and the encrypted one appears once it is.
    proof: src/features/settings/components/ExportFormSheet.tsx#ExportFormSheet
  - says: A decrypted export asks the phone's lock before it is written.
    proof: src/features/settings/lib/backup/backup.ts#exportRecordBackup
---

Un export, c'est toute ta bibliothèque dans un seul .zip, fait maintenant, par toi, pour la garder ou la déplacer.

Ouvre **{{label backup.sectionExport}}** sous **{{label backup.title}}**.

{{walk backup-export}}

Touche **{{label backup.exportBackup}}** et choisis une forme. La feuille s'ouvre que tu aies ou non enregistré ta clé de récupération. Tant que tu ne l'as pas fait, seule la forme déchiffrée est proposée, et le verrou de ton téléphone est demandé avant l'écriture. La forme chiffrée apparaît dès que tu enregistres la clé.

## Chiffré

**{{label backup.exportEncrypted}}** est la forme recommandée. Il s'ouvre dans Veloq sur un autre téléphone, ou sur un ordinateur avec ta clé de récupération. Quelqu'un qui trouve le fichier ne peut pas le lire.

## Déchiffré

**{{label backup.exportDecrypted}}** est ouvert et sans protection. Les activités sont de simples fichiers FIT et le dossier est du JSON lisible. Veloq t'avertit, car le fichier contient l'emplacement de ton domicile et des tracés non raccourcis, et quiconque l'a peut lire ton entraînement. Choisis-le quand un autre programme doit lire le fichier, et garde-le privé.

La page **{{label backup.exportOpenGuide}}** se trouve sur le site : [ouvrir un export sur ton ordinateur](/open-export/).

## Lequel est une sauvegarde

Un export n'est pas une programmation. C'est une copie faite un jour donné. Pour une copie qui se tient à jour toute seule, utilise la [sauvegarde automatique](../in-five-minutes/).

## Une chose à savoir sur le domicile

Un export est une copie complète. Il ne raccourcit pas les tracés. [Laisser ton domicile de côté](../leaving-home-out/) explique quels exports le font.
