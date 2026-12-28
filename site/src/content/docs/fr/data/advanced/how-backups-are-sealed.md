---
title: Comment les sauvegardes sont scellées
description: De quoi est fait un fichier de sauvegarde scellé, quelles clés l'ouvrent, quand une copie est écrite et combien de temps chaque destination garde les anciennes.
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

Une sauvegarde est scellée avant de quitter le téléphone. Cette page dit ce que cela veut dire, pour que tu puisses en juger, et ce que Veloq fait des copies.

Tu actives les sauvegardes, tu choisis où elles vont et tu gardes la clé de récupération sous **{{label backup.title}}**, accessible depuis les Réglages sous {{label settings.groupKeeps}}.

{{walk settings-backup}}

## Deux clés, une clé de données

Chaque sauvegarde est chiffrée avec une **clé de données** aléatoire, créée une fois pour ta bibliothèque. La clé de données n'est jamais stockée à nu. Elle est stockée enveloppée, c'est-à-dire chiffrée sous une autre clé, et une sauvegarde peut contenir deux enveloppes :

| Enveloppe | Ouverte par | Faite avec |
|---|---|---|
| Récupération | La clé de récupération que tu as tapée ou collée | Argon2id, puis AES-256-GCM |
| Plateforme | Une clé aléatoire que le compte de ton téléphone garde pour toi | HKDF-SHA256, puis AES-256-GCM |

La clé de plateforme vit dans le Trousseau iCloud sur iPhone, et dans le Block Store de Google sur Android là où la sauvegarde chiffrée de bout en bout est disponible. Elle sert à ce qu'une restauration sur un nouveau téléphone connecté au même compte n'ait rien à taper. Veloq l'essaie d'abord en silence et demande la clé de récupération quand elle n'ouvre pas le fichier. Elle ne peut pas servir sur un ordinateur, seule la clé de récupération le peut.

Changer ta clé de récupération crée une toute nouvelle clé de données, donc l'ancienne clé de récupération n'ouvre plus rien de ce qui est scellé ensuite. Tout est chiffré de nouveau sous la nouvelle clé et renvoyé à chaque destination. Un fichier fait sous l'ancienne clé demande toujours l'ancienne clé.

### La clé de récupération

Elle fait 16 octets aléatoires, affichés en 26 lettres et chiffres (de A à Z et de 2 à 7) en groupes de quatre avec un dernier groupe de deux. Quand tu la retapes, les espaces, les tirets et la casse sont ignorés. Elle s'affiche une fois que le verrou de ton téléphone a confirmé que c'est bien toi, avec Face ID, Touch ID, une empreinte ou le code PIN du téléphone, quand le téléphone a un verrou, et **{{label backup.recoveryKeyChange}}** en crée une nouvelle.

Aucune sauvegarde n'est écrite ni envoyée tant que la clé n'est pas enregistrée, donc une sauvegarde n'est jamais scellée sous une clé que tu ne pourrais pas retrouver. Un téléphone qui avait la sauvegarde automatique activée sans clé enregistrée affiche **{{label backup.pausedForKey}}** jusqu'à ce que tu l'enregistres.

| Tu as | Résultat |
|---|---|
| La clé de récupération et une sauvegarde | Se restaure sur n'importe quel téléphone, ou s'ouvre sur un ordinateur |
| Un ancien téléphone qui marche encore | Change la clé de récupération dessus et sauvegarde de nouveau |
| Pas de clé de récupération | Ne peut pas être ouverte par l'enveloppe de récupération. Personne n'en détient de double |

Savoir si une restauration sans la clé de récupération s'ouvre grâce à la clé de plateforme n'a pas été essayé sur des appareils pour cette page, et ce n'est pas promis ici.

## Le fichier

Un fichier scellé est organisé ainsi :

| Partie | Taille | Contient |
|---|---|---|
| Nombre magique | 8 octets | Les lettres `VQSEALED` |
| Version du format | 2 octets | 1 |
| Longueur de l'en-tête | 4 octets | Petit-boutiste, jusqu'à 64 Kio |
| En-tête | selon ce qu'il indique | JSON : le type, les paramètres de dérivation de clé, le chiffrement, l'identifiant de clé, les enveloppes, et le nonce et l'encodage de la charge utile |
| Corps | le reste | La charge utile, chiffrée avec AES-256-GCM |

L'en-tête entier est authentifié avec le corps, donc modifier n'importe lequel de ses champs fait échouer le fichier avant qu'un octet soit lu. La dérivation de clé demande {{fact seal.memoryMiB}} Mio de mémoire, {{fact seal.passes}} passes et {{fact seal.lanes}} voie. Un lecteur refuse un en-tête qui demande plus de {{fact seal.mostMemoryMiB}} Mio, {{fact seal.mostPasses}} passes ou {{fact seal.mostLanes}} voies, puisque l'en-tête est lu avant que quoi que ce soit dedans soit vérifié. [Les fichiers que Veloq lit et écrit](../file-formats/) détaille, octet par octet, ce que contient le corps.

### Cinq types de fichier

| Type | Contient | Porte les enveloppes |
|---|---|---|
| Record | Tes noms, sections et réglages | Oui |
| Mois d'activités | Un mois civil d'activités | Non |
| Liste des mois | Quels mois une destination contient | Non |
| Bien-être | Lignes de sommeil, fréquence cardiaque au repos, VFC et poids, et ton nom, ton sexe et ta date de naissance | Non |
| Activité | Séances de musculation que tu as enregistrées | Non |

Seul le record porte les enveloppes. Les quatre autres sont chiffrés avec la même clé de données et la nomment par son identifiant, donc une destination ne contient qu'un exemplaire des enveloppes et pas un par fichier. La conséquence : le record doit se trouver à côté des activités, car un mois d'activités seul ne peut pas être ouvert.

Les noms suivent le même schéma. Le record s'appelle `veloq-backup-YYYY-MM-DD-HHMMSS.sealed`. Les autres portent l'identifiant de clé, écrit en lettres minuscules et chiffres : `veloq-pack-<key id>-YYYY-MM.sealed` pour un mois, `veloq-packs-<key id>.manifest.sealed` pour la liste, `veloq-wellness-<key id>.sealed` et `veloq-activity-<key id>.sealed`.

## Ce que contient une sauvegarde

Tu choisis trois périmètres sous **{{label backup.sectionDestinations}}**, dans **{{label backup.sectionWhat}}** :

| Périmètre | Contient | Sur Android | Sur iPhone |
|---|---|---|---|
| {{label backup.scopeMetadata}} | Noms et modifications de sections, réglages | Toujours | Toujours |
| {{label backup.scopeActivity}} | Fichiers d'activité, flux et chiffres calculés à partir d'eux | Activé | Désactivé, sauf là où le téléphone a déjà envoyé des activités |
| {{label backup.scopeWellness}} | Sommeil, fréquence cardiaque au repos, VFC, poids | Activé | Désactivé |

Ce sont les valeurs par défaut avant que tu choisisses. Ne figurent jamais dans aucune sauvegarde : les identifiants et les clés, les choix Garmin, l'autorisation d'envoi, la progression de lecture de chaque source de santé, l'état des Nouveautés et de la carte de soutien, l'heure de la dernière synchronisation, et les coordonnées de ton domicile d'export. La sauvegarde indique seulement qu'un domicile a été défini et son rayon, donc après une restauration tu redéfinis le domicile.

## Quand une copie est écrite

- Après une synchronisation et quand l'app passe en arrière-plan, au plus une fois toutes les 24 heures.
- À l'ouverture de l'app, quand la sauvegarde automatique est activée et que la dernière copie date de plus de 7 jours, ou quand une copie est encore due.
- À la reconnexion, seulement pour envoyer une copie encore due.
- Quand tu actives **{{label backup.autoBackup}}**, tout de suite.

Il n'y a pas de planification nocturne : l'app doit avoir été ouverte. Chaque copie du record est ensuite relue depuis la destination et comparée par taille et SHA-256 à ce qui a été envoyé, et une copie qui diffère ne compte pas comme une sauvegarde et est renvoyée. Un mois d'activités est envoyé avec sa propre vérification. Une destination en échec est réessayée toute seule.

## Où vont les copies

Chaque exécution écrit aussi le record sur le téléphone lui-même, en remplaçant le précédent. La sauvegarde d'appareil de l'iPhone emporte ce fichier, donc un téléphone configuré à partir d'elle le retrouve. La sauvegarde propre à Android est désactivée pour Veloq et n'emporte rien.

| Destination | Contient | Anciennes copies |
|---|---|---|
| Un dossier | Tous les périmètres choisis, sauf un dossier dans iCloud Drive, qui ne prend que les noms, sections et réglages | Conservées |
| Google Drive (Android) | Tous les périmètres choisis, dans un dossier caché que seul Veloq peut ouvrir | Élaguées |
| iCloud Drive (iPhone) | Noms, sections et réglages seulement | Élaguées |
| WebDAV, comme Nextcloud | Tous les périmètres choisis, dans un dossier nommé Veloq | Conservées |

iCloud Drive ne prend que les noms, les sections et les réglages. Activer les données d'activité ou le bien-être sur un iPhone arrête les sauvegardes iCloud, après un avertissement.

Une adresse WebDAV peut commencer par `http://` sur n'importe quel hôte. L'app demande d'abord au serveur s'il répond en `https://` et passe à cette adresse quand c'est le cas. Quand il ne répond qu'en `http://`, l'app avertit que le mot de passe circule en clair. Les nouvelles sauvegardes sont chiffrées avant de quitter le téléphone dans les deux cas.

### Ce que l'élagage garde

Google Drive et iCloud Drive sont des espaces que tu ne peux pas parcourir dans l'app, donc une sauvegarde par jour les ferait grossir sans fin. Après chaque exécution, ils gardent les copies suivantes et suppriment le reste :

- les {{fact backup.keepNewest}} copies les plus récentes ;
- la copie la plus récente de chacune des {{fact backup.keepWeeks}} semaines les plus récentes qui en contiennent une, les semaines commençant le lundi ;
- la copie la plus récente de chacun des {{fact backup.keepMonths}} mois les plus récents qui en contiennent une.

Il compte les semaines et les mois qui contiennent une copie, pas les semaines civiles, donc une longue interruption ne te coûte pas les copies de part et d'autre. La copie qui vient d'être écrite n'est jamais supprimée, et une exécution dont la propre copie n'est pas dans la liste ne supprime rien. Les dossiers et WebDAV grossissent jusqu'à ce que tu fasses le ménage.

### Anciennes copies en clair

La version précédente écrivait des zips non chiffrés. Veloq ne les supprime pas pour toi, parce que rien sur le téléphone ne prouve quels zips il a écrits. Ils restent sur la destination, lisibles par quiconque a accès à cet endroit, jusqu'à ce que tu les supprimes. Ouvre l'historique des sauvegardes, choisis une copie en clair et supprime-la. Là où l'historique ne propose pas de suppression, retire le fichier dans l'app propre à la destination. Les zips en clair sont toujours lus : une restauration accepte `.sealed`, `.zip`, l'ancien fichier de réglages `.veloq` et l'ancienne copie de base de données `.veloqdb`.

## Données de santé

Avant qu'une copie scellée qui contient des données de Health Connect ou d'Apple Santé parte quelque part, l'app demande une fois pour chacune des deux, et n'envoie rien tant que tu n'as pas accepté.
