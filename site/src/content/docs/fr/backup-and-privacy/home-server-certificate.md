---
title: Le certificat d'un serveur à la maison
description: Pourquoi un serveur WebDAV ou Nextcloud chez toi peut échouer au test de connexion, et comment faire confiance à son certificat sur ton téléphone.
sidebar:
  order: 11
translatedFrom: 5d1c96b637075478f3e48224be471f5843fab8d8
claims:
  - says: Android trusts an authority installed on the phone for the backup server, and never for the app's own services.
    proof: src/plugins/with-plain-http-transport.js
  - says: A certificate the phone does not trust fails the connection test with its own message, and the form links to this page under it.
    proof: src/features/settings/components/WebdavConfigForm.tsx
  - says: A certificate from a public authority is trusted without installing anything, and the message says so.
    proof: src/features/settings/lib/autobackup/webdavTestMessage.ts
---

Un serveur WebDAV ou Nextcloud que tu héberges chez toi peut utiliser un certificat auquel ton téléphone ne fait pas confiance. Son autorité est une autorité que le téléphone n'a jamais reçue. Dans ce cas, **Tester la connexion** affiche :

> Le certificat de ce serveur n'est pas reconnu par ce téléphone.

Tu as deux façons de contourner ça. Utiliser un certificat d'une autorité publique, qui n'exige rien d'installé. Ou installer sur le téléphone le certificat de l'autorité qui a signé le certificat de ton serveur, comme ci-dessous.

## Sur Android

1. Copie le fichier de certificat de l'autorité sur le téléphone.
2. Ouvre **Paramètres**, puis **Sécurité**, puis **Chiffrement et identifiants**.
3. Choisis **Installer un certificat**, puis **Certificat CA**, et sélectionne le fichier.

Android fait confiance à une autorité installée ainsi pour ton serveur de sauvegarde. Il ne lui fait jamais confiance pour les services propres à Veloq : une autorité installée sur le téléphone ne peut donc pas lire le trafic entre l'app et intervals.icu ou veloq.fit.

## Sur iPhone

1. Installe le profil qui contient le certificat de l'autorité. Ouvre le fichier sur le téléphone et suis les instructions.
2. Ouvre **Réglages**, puis **Général**, puis **Informations**, puis **Réglages de confiance des certificats**, et active l'autorité à cet endroit.

## Puis teste à nouveau

Appuie sur **Tester la connexion** dans le formulaire WebDAV. S'il signale encore le certificat, l'autorité n'est pas celle qui a signé le certificat du serveur, ou le profil ou le fichier n'a pas été installé.
