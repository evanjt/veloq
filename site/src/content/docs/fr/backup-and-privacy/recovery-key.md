---
title: La clé de récupération
description: Ce qu'est la clé de récupération, où la garder, et ce qui se passe si tu la perds.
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

Tes sauvegardes sont scellées. La clé de récupération est ce qui les ouvre sur un téléphone qui n'a jamais vu ta bibliothèque.

Ouvre **{{label backup.sectionRecoveryKey}}** sous **{{label backup.title}}**.

{{walk backup-recovery-key}}

{{diagram backup-key-opens-backup}}

## L'afficher

La clé s'affiche après que le téléphone a confirmé que c'est bien toi, avec le verrou que tu utilises déjà. Si tu annules, **{{label backup.recoveryKeyUnlock}}** redemande. La clé est une suite de courts groupes, et tu peux la retaper avec ou sans les espaces.

## La garder

Choisis ce que tu retrouveras dans un an :

- **{{label backup.recoveryKeyCopy}}** la met dans le presse-papiers, pour la coller ailleurs. Android est prévenu que le texte est sensible, donc il est masqué des aperçus. Sur iPhone, elle reste hors de tes autres appareils et est retirée au bout de deux minutes. Android n'a pas un tel minuteur : la clé y reste jusqu'à ce que tu copies autre chose.
- **{{label backup.recoveryKeySavePasswordManager}}** la remet à ton gestionnaire de mots de passe.
- **{{label backup.recoveryKeySaveFile}}** écrit un petit fichier texte que tu peux t'envoyer ou imprimer. Veloq supprime sa copie une fois que tu as enregistré le fichier sur le téléphone ou que tu as quitté. Quand tu l'envoies par une autre app, la copie est supprimée la prochaine fois que Veloq passe au premier plan, une minute ou plus plus tard, pour que l'autre app ait le temps de la lire. Les anciennes versions laissaient une copie dans le cache, et Veloq la retire au lancement.

Garde-la ailleurs que sur le téléphone. Une clé qui ne vit que sur le téléphone que tu perds n'est pas une clé de récupération.

L'entrée du gestionnaire de mots de passe et le fichier portent le jour où la clé a été créée. Une clé créée un autre jour est enregistrée comme une nouvelle entrée, elle ne remplace donc pas celle que tu as déjà.

## Dire à Veloq que c'est fait

Touche **{{label backup.recoveryKeyIveSaved}}** dès que la clé est quelque part où tu la retrouveras. Veloq te croit sur parole et continue, et les sauvegardes qui attendaient la clé sont libérées. Tu n'as rien à prouver.

Si tu veux d'abord t'assurer que ta copie est lisible, touche **{{label backup.recoveryKeyCheckCopy}}**. Veloq te demande deux groupes de la clé. Un groupe faux te demande de vérifier et de réessayer, et rien n'est perdu. Tu peux aussi toucher **{{label backup.recoveryKeySkip}}** à cette étape pour marquer la clé comme enregistrée sans les taper. Une sauvegarde ne peut toujours pas s'ouvrir sur un nouveau téléphone sans la clé, alors garde la copie.

## Si tu la perds

Une sauvegarde scellée avec une clé que personne ne détient ne peut pas être ouverte. Veloq ne peut ni réinitialiser ni récupérer la clé : l'issue dépend donc de ce qu'il te reste.

**Si tu as encore ce téléphone**, la clé peut être remplacée. Touche **{{label backup.recoveryKeyChange}}**, après que le verrou de ton téléphone a confirmé que c'est bien toi. Une nouvelle clé est créée et affichée. Les sauvegardes continuent d'utiliser l'ancienne clé jusqu'à ce que tu enregistres la nouvelle : garde donc l'ancienne jusque-là et ne la jette pas quand tu touches Changer. Une fois la nouvelle clé enregistrée, tout est chiffré de nouveau avec elle et renvoyé à chaque destination, et les anciennes sauvegardes qui s'y trouvent sont supprimées dès que les nouvelles sont confirmées. L'ancienne clé n'ouvre rien de ce qui est fait ensuite. Un fichier que tu as déjà exporté ou copié ailleurs s'ouvre toujours avec l'ancienne clé, alors garde l'ancienne tant que ces fichiers existent.

**Si tu perds à la fois ce téléphone et la clé**, personne ne peut ouvrir la sauvegarde, Veloq non plus. C'est définitif. Tu repartirais des services et des fichiers d'où viennent tes activités.

Si une restauration demande la clé et que tu ne l'as pas, **{{label backup.recoveryKeyNoKey}}** indique où chercher. Ouvre Veloq sur ton ancien téléphone si tu l'as encore, ou regarde dans ton gestionnaire de mots de passe et dans tes fichiers enregistrés. Si aucun n'a la clé, personne ne peut ouvrir cette sauvegarde, Veloq non plus.
