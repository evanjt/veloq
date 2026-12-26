---
title: Façons d'entrer
description: Toutes les façons de faire entrer tes activités dans Veloq, et ce que chacune t'apporte.
sidebar:
  order: 2
translatedFrom: fb7bf0d474c955f6b7dcf59472edf68f25cf8281
claims:
  - says: The first screen offers the demo, recording on the phone, intervals.icu, a Garmin key, starting without an account and, on a phone with one, the health store, and under "Other ways in" a restore, connecting both, importing from a computer, signing up and an API key.
    proof: src/features/auth/screens/LoginScreen.tsx
  - says: Setting up both signs in with intervals.icu first and then opens a sheet for the Garmin key, which can be skipped, and the key is added beside the intervals.icu sign-in.
    proof: src/features/auth/components/GarminSetupHost.tsx
  - says: Starting without an account opens a library filled from files, and wipes nothing already on the phone.
    proof: src/shared/app/AuthStore.ts#enterFilesMode
  - says: An API key is checked with intervals.icu before it is kept.
    proof: src/features/auth/hooks/useApiKeyLogin.ts
  - says: Signing in with intervals.icu asks for read access to activities, wellness, the calendar and settings, and asks for write access to activities when the first recording wants to upload.
    proof: src/features/auth/constants.ts
  - says: Signing in to an account over a library with the same identity adopts it, and signing out keeps the library on the phone.
    proof: src/features/auth/lib/accountChange.ts
  - says: Import takes FIT, GPX and TCX files, each also gzipped, and skips files already in the library.
    proof: modules/veloqrs/rust/veloq-import/src/walk.rs
  - says: Inside a folder or an archive, import opens zip, 7z and tar archives and gzip, bzip2, xz and Zstandard files, nested in each other, and knows each by its first bytes when its name is wrong.
    proof: modules/veloqrs/rust/veloq-import/src/walk.rs#READABLE
  - says: One pick takes files and archives together, and the picker, a file shared or opened into the app, and Connect all offer what the import reads from the same table.
    proof: src/shared/native/readable.ts
---

Le premier écran commence par **{{label login.tryDemo}}**, une bibliothèque d'exemple qui ne garde rien, puis propose plusieurs portes. Elles mènent toutes au même endroit, une bibliothèque sur ton téléphone, et diffèrent par ce qui la tient à jour. Tu pourras ajouter d'autres sources plus tard, alors ce premier choix n'engage à rien.

## Les départs

**{{label login.startRecord}}** ouvre une bibliothèque vide sur l'écran d'enregistrement. Il n'a besoin d'aucun compte et garde chaque enregistrement sur le téléphone.

**{{label login.loginWithIntervals}}** est le plus complet. Les nouvelles activités arrivent toutes seules, avec tes chiffres de bien-être, le calendrier planifié et les propres calculs d'intervals.icu. Veloq demande un accès en lecture à tes activités, ton bien-être, ton calendrier et tes réglages, et ne redemande un accès en écriture que lorsque ton premier enregistrement veut être envoyé. L'échange de code passe par `auth.veloq.fit`, un petit relais qui détient le secret de l'appli et aucune de tes données. Il faut une connexion réseau. Pas encore de compte ? **{{label login.createAccount}}** ouvre la page d'inscription d'intervals.icu.

**{{label login.startWithoutAccount}}** est celui où il n'y a rien à créer. Il ouvre une bibliothèque vide et t'emmène vers l'import de fichiers, pour que tu apportes ce que tu as déjà. Tout fonctionne ensuite sur ton téléphone : sections, itinéraires, forme, sauvegardes et enregistrement. Tu renonces seulement à l'arrivée automatique des nouvelles activités, puisque rien n'alimente la bibliothèque.

**{{label login.startGarmin}}** ouvre une feuille qui t'emmène vers la page des clés de Garmin, puis accepte la clé que tu colles. Il n'a pas besoin de compte intervals.icu : Garmin envoie tes activités et ton bien-être, et Veloq cherche les nouvelles à l'ouverture de l'appli.

Sous chaque bouton, l'écran liste ce que ce départ apporte et quand il te prévient, pour que tu choisisses en connaissant les compromis. Veloq n'a pas de compte à lui : tu peux ajouter ou retirer n'importe quelle source plus tard, et ta bibliothèque reste.

Le départ avec le magasin de santé s'affiche sur un téléphone qui en a un. Il ouvre la bibliothèque, puis demande l'accès à ce magasin.

## Garmin et intervals.icu ensemble

**{{label login.startBoth}}** te connecte à intervals.icu, puis ouvre la feuille de la clé Garmin. La clé s'ajoute à côté de la connexion intervals.icu sans jamais la remplacer, donc les alertes push et le calendrier d'intervals.icu restent actifs. **{{label login.garminSheetSkip}}** laisse Garmin pour plus tard, et le connecteur Garmin sous Sources l'ajoute quand tu veux.

| Données | intervals.icu | Clé Garmin | Les deux |
| --- | --- | --- | --- |
| Activités | {{label login.compareKindActivities}} | {{label login.compareKindActivities}} | {{label login.compareKindActivities}} |
| Bien-être | {{label login.compareKindWellness}} | {{label login.compareKindWellness}} | {{label login.compareKindWellness}} |
| Calendrier | {{label login.compareKindCalendar}} | aucun | {{label login.compareKindCalendar}} |
| Alertes | {{label login.compareNotifyPush}} | {{label login.compareNotifyOnOpen}} | {{label login.compareNotifyPush}} |

## Importer des fichiers

Commencer sans compte t'amène à **{{label importCollection.title}}**, accessible aussi depuis Réglages, sous **{{label settings.groupKeeps}}**.

{{walk settings-import}}

Il accepte les fichiers FIT, GPX et TCX, chacun aussi en gzip, et leurs archives, le tout en une seule sélection, ou un dossier entier. Dans un dossier ou une archive, il ouvre les archives zip, 7z et tar et les fichiers gzip, bzip2, xz et Zstandard, même imbriqués les uns dans les autres, et il se fie au contenu d'un fichier quand son nom se trompe. Les fichiers déjà dans la bibliothèque sont ignorés. Veloq lit aussi les exports de compte complets. Un fichier partagé avec Veloq ou ouvert dedans depuis une autre appli suit le même chemin, quelle que soit l'archive qui le contient.

## Depuis un ordinateur

**{{label login.importFromComputer}}**, sous **{{label login.otherWays}}**, démarre lui aussi sans compte, mais ouvre **{{label remoteLink.title}}** : un moyen de lier le navigateur d'un ordinateur au téléphone et d'y envoyer des activités. La page qui lui est consacrée se trouve dans [Connect](../../connect/).

{{walk settings-linked-devices}}

## Autres façons de te connecter

Sous **{{label login.otherWays}}** se trouvent la restauration et la clé, à côté de **{{label login.startBoth}}**, de l'import depuis un ordinateur et de **{{label login.createAccount}}** :

{{walk sign-in-other-ways}}

- **{{label backup.restoreFromBackup}}** ramène une bibliothèque à partir d'une sauvegarde Veloq. Voir [sauvegarde et confidentialité](../../data/).
- **{{label login.useApiKey}}** te connecte à intervals.icu avec une clé que tu copies dans ses réglages de développeur. Veloq la vérifie auprès d'intervals.icu avant de la garder. C'est la voie à prendre quand OAuth ne marche pas, avec un prix : pas de notifications push.

Un téléphone sans magasin de santé n'a pas de départ avec un magasin de santé. Ajoute Health Connect ou Apple Health ensuite depuis **{{label settings.account}}**.

## Tu as déjà une bibliothèque ?

Se déconnecter garde ta bibliothèque sur le téléphone, et te reconnecter avec le même compte la retrouve là où elle était.
