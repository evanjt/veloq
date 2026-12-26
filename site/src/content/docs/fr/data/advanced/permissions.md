---
title: Autorisations
description: Chaque autorisation que Veloq demande au téléphone, quand il la demande, et ce qu'il fait sans elle.
sidebar:
  order: 4
translatedFrom: cb12437316414079ad3f8146a965fc3b4d644c1f
claims:
  - says: Veloq installs on iOS and Android versions from a floor set in the build.
    proof: app.json#deploymentTarget
  - says: The iPhone prompts say why each permission is asked, and the camera, local network, Face ID and Bluetooth reasons are the app's own words.
    proof: src/plugins/nativeStrings.js#INFO_PLIST_STRINGS
  - says: The Android build declares location, a location foreground service, network state, notifications, vibration and Health Connect reads, and blocks audio recording, drawing over other apps and the old storage permissions.
    proof: app.json#blockedPermissions
  - says: Calendar writing and activity writing on intervals.icu are asked together, on the Keep my plan in step switch's own tap, and sign-in asks for read access only.
    proof: src/features/settings/components/PlanExchangeGroup.tsx
  - says: Android 12 and later scan for Bluetooth sensors with no location grant, and the older Bluetooth permissions stop at Android 11.
    proof: src/plugins/with-android-bluetooth.js#configureManifest
  - says: The Always location prompt is asked once, on iPhone only, after an activity started from a quick-start surface is running.
    proof: src/features/recording/hooks/useAlwaysLocationPrompt.ts#useAlwaysLocationPrompt
  - says: An Android recording is a foreground service on the foreground grant alone, with no background location.
    proof: src/features/recording/hooks/useAlwaysLocationPrompt.ts
  - says: Health Connect reads are the twelve permissions the manifest declares.
    proof: src/plugins/with-android-health-connect.js
  - says: The Apple Health entitlement is read only.
    proof: src/plugins/with-ios-health.js
  - says: The camera scans the QR code of a Nextcloud app password and a link code.
    proof: src/features/settings/components/LinkedDevices.tsx#QrScanner
  - says: Face ID, Touch ID, a fingerprint or the phone's PIN is asked before the recovery key is shown, and to open Veloq when App lock is on.
    proof: src/shared/app/deviceAuthentication.ts
---

Veloq demande une autorisation au moment où une fonction en a besoin, pas au lancement, et il fonctionne sans celles que tu refuses, sauf là où le tableau dit ce qui s'arrête.

Veloq tourne sur {{fact os.iosMin}} et plus récent sur iPhone, et sur Android {{fact os.androidMin}} et plus récent.

| Autorisation | iPhone | Android | Demandée quand |
|---|---|---|---|
| Position | Pendant l'utilisation de l'app. « Toujours » est demandé une fois, pour démarrer depuis Siri, le Centre de contrôle ou un widget | Pendant l'utilisation de l'app | Tu lances un enregistrement, ou tu demandes ta position sur une carte |
| Bluetooth | Oui | Recherche et connexion | Tu associes un capteur |
| Caméra | Oui | Oui | Tu scannes un mot de passe d'application Nextcloud, ou le code d'un ordinateur que tu lies |
| Notifications | Oui | Oui | Tu actives les notifications |
| Santé | Apple Santé, lecture seule | Health Connect, lecture seule | Tu l'ajoutes comme source |
| Réseau local | Oui | Non demandé | Un ordinateur de ton réseau trouve ton téléphone pour se lier |
| Face ID, empreinte ou code PIN | Face ID ou Touch ID, sinon le code | Empreinte ou code PIN | Tu affiches la clé de récupération, ou tu ouvres Veloq avec le verrouillage de l'app activé. Rien n'est demandé sur un téléphone sans verrouillage |

Un iPhone récent peut aussi exiger Face ID pour n'importe quelle app depuis l'écran d'accueil. C'est le verrou du téléphone lui-même, distinct du [verrouillage de l'app](../../../backup-and-privacy/app-lock/) de Veloq.

## intervals.icu

Il s'agit d'une autorisation sur ton compte intervals.icu, pas sur le téléphone. La connexion OAuth demande l'accès en lecture aux activités, au bien-être, au calendrier et aux réglages, et rien d'autre.

| Autorisation | Quand elle est demandée | À quoi elle sert |
|---|---|---|
| Écriture des activités | Ton premier enregistrement, ou l'interrupteur ci-dessous | Envoyer un enregistrement, et envoyer les appariements |
| Écriture du calendrier | L'activation de **{{label planExchange.switch}}** | Envoyer tes propres entrées de plan et leurs modifications |

Les deux sont demandées ensemble, sur une seule page, par l'appui sur l'interrupteur lui-même. Refuser l'écriture du calendrier laisse l'interrupteur désactivé. Refuser l'écriture des activités envoie les entrées et garde les appariements dans Veloq. Une clé d'API personnelle détient déjà les deux et n'affiche aucune page. Voir [échanger les plans](../../../sources/exchanging-plans/).

## Position

L'enregistrement s'en sert pour tracer ton parcours, et les cartes pour montrer où tu es. Sur iPhone, **Toujours** est facultatif et demandé une fois, après qu'une activité lancée depuis un accès rapide a démarré. Si tu refuses, chaque activité lancée dans l'app s'enregistre quand même avec l'autorisation « Pendant l'utilisation ».

Veloq n'a aucune position en arrière-plan sur Android. Un enregistrement est un service au premier plan qui affiche une notification tant que l'activité est en cours, et il fonctionne avec la seule autorisation au premier plan.

## Bluetooth

Veloq se connecte aux capteurs de fréquence cardiaque, de puissance et de cadence. Sur Android 12 et plus récent, la recherche n'a pas besoin d'autorisation de position. Sur Android 11 et plus ancien, Veloq utilise les anciennes autorisations Bluetooth, qu'il ne déclare que pour ces versions, et les règles d'Android pour elles s'appliquent. Un téléphone sans matériel Bluetooth fait quand même tourner Veloq, et l'écran des capteurs le dit.

## Caméra

Pour deux codes : le QR code d'un mot de passe d'application Nextcloud, quand tu configures une sauvegarde WebDAV, et le code d'un ordinateur quand tu en lies un. Elle n'enregistre pas de son.

## Santé

Sur iPhone, Veloq lit les séances d'Apple Santé, avec leurs parcours, fréquence cardiaque, puissance, cadence, vitesse et distance, et, si le bien-être est activé, la fréquence cardiaque au repos, la variabilité de la fréquence cardiaque, le sommeil, le poids et les pas. Sur Android, Health Connect donne la même chose via les autorisations de lecture que Veloq déclare : exercice et ses parcours, fréquence cardiaque, puissance, vitesse, distance, dénivelé positif, fréquence cardiaque au repos, variabilité de la fréquence cardiaque, sommeil, poids et l'historique plus ancien. Veloq demande à lire depuis l'un ou l'autre et ne déclare aucune écriture.

## Ce que Veloq demande à Android de ne pas avoir

Veloq bloque les autorisations d'enregistrement audio, d'affichage par-dessus d'autres apps, et de lecture et d'écriture du stockage partagé. C'est le sélecteur de fichiers du téléphone qui permet à Veloq de lire un fichier que tu choisis.

## Réseau local et clé de récupération

Un ordinateur du même réseau trouve ton téléphone grâce au réseau local, et iOS te demande d'abord. La clé de récupération s'affiche une fois que le verrou de ton téléphone a confirmé que c'est bien toi, quand un verrou est défini.
