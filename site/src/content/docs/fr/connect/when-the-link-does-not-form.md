---
title: Quand la liaison ne se fait pas
description: Ce que signifie chaque message de la page, et que faire.
sidebar:
  order: 5
translatedFrom: f82f5a47e2284351352743020d27e82c38931bba
claims:
  - says: Writes need Veloq in front on the phone, and a write while it is locked answers that the phone is locked.
    proof: modules/veloqrs/rust/veloqrs/src/remote/service.rs#PHONE_LOCKED
  - says: A wake lets the phone answer reads for a short window while Veloq is not open.
    proof: src/features/settings/lib/deviceLink/remoteLink.ts#WAKE_WINDOW_MS
  - says: There is no relay of data, so if the two devices cannot form a direct path the link does not work.
    proof: modules/veloqrs/rust/veloq-link/src/lib.rs
  - says: A link code lasts two minutes and can be used once.
    proof: modules/veloqrs/rust/veloq-link/src/pairing.rs#PAIRING_TTL_SECS
  - says: A link lapses after thirty days without a connection.
    proof: modules/veloqrs/rust/veloq-link/src/pairing.rs#LINK_TTL_SECS
  - says: A page and a phone that do not speak the same version of the link say which one to update.
    proof: web/connect/link.ts
  - says: Clearing the browser's data makes the page forget its link.
    proof: web/connect/session.ts
---

La plupart des problèmes avec Connect relèvent d'une de trois choses : le téléphone n'est pas ouvert, le code est périmé, ou les deux appareils ne se trouvent pas. Les messages ci-dessous sont les mots de la page et du téléphone.

{{walk connect-read-errors}}

## La page et le téléphone

| Tu vois | Cela signifie | Que faire |
|---|---|---|
| **Ouvre Veloq sur ton téléphone et garde-le déverrouillé** | Le téléphone ne répond pas. | Ouvre Veloq et laisse-le au premier plan. La page se connecte toute seule. |
| **Ouvre Veloq sur ton téléphone pour modifier ceci** | La lecture peut venir de la copie ou d'un court réveil, mais un changement demande l'app au premier plan. | Ouvre Veloq sur le téléphone et recommence. |
| **A besoin de ton téléphone** | Cette page n'est pas dans la copie sur cet ordinateur. | Ouvre Veloq sur le téléphone. |
| **Code de liaison invalide, ou expiré**, sur le téléphone | Le code a plus de {{fact link.pairingSeconds}} secondes, ou a déjà servi. | Prends un nouveau code sur la page et scanne à nouveau. |
| **Mets Veloq à jour sur ton téléphone** | Le téléphone est plus ancien que ce que la page parle. | Mets Veloq à jour, puis recharge la page. |
| **Recharge cette page** | Le téléphone est plus récent que la page. | Recharge. Si ça persiste, la page plus récente n'est pas encore en ligne. |
| **Ce navigateur ne peut pas se lier au téléphone** | Le navigateur ne peut pas établir la connexion ni garder sa clé. | Utilise un Chrome, Edge ou Firefox récent. |
| **Ce navigateur a oublié sa liaison** | Ses données stockées ont été effacées. | Scanne à nouveau. |

{{walk connect-phone-behind}}

## Lié, mais la page attend

Une liaison demande que le téléphone soit ouvert pour la plupart des choses. La lecture depuis la copie fonctionne sans, et une notification push peut réveiller le téléphone quelques secondes pour récupérer ce qui a changé. Les écritures, les imports et les exports demandent toujours Veloq ouvert et au premier plan.

Sur un iPhone, un réveil qui n'est pas délivré affiche à la place une notification à toucher.

Après une déconnexion sur le téléphone, ou quand le téléphone est hors de portée depuis un moment, la page propose **Notifier le téléphone**. Elle demande à l'intermédiaire d'afficher une notification sur le téléphone, que tu touches pour ouvrir Veloq. La page dit quand la demande a été envoyée. L'intermédiaire permet une telle notification par jour pour chaque liaison, donc un deuxième appui le même jour est refusé, et la page le dit.

## Les deux appareils ne se trouvent pas

Veloq n'utilise aucun serveur pour porter tes données. Les appareils se rencontrent grâce à un intermédiaire qui les présente, puis parlent directement. Si aucun chemin direct ne se forme, la liaison ne fonctionne pas, et il n'y a aucun relais de secours.

- Mets d'abord les deux sur le même Wi-Fi. Le conseil de la page elle-même quand elle ne joint pas le téléphone est le même.
- Sous **{{label remoteLink.title}}**, **{{label remoteLink.advancedTitle}}**, vérifie que **{{label remoteLink.directTitle}}** est activé. Il l'est par défaut. Le téléphone y montre chaque adresse sur laquelle il répond, chacune avec son propre **{{label remoteLink.directAddressCopy}}**.
- Avec un VPN, le téléphone a plus d'une adresse, et l'ordinateur n'en joint que certaines. Quand la page dit que le téléphone n'a pas répondu, elle propose une case pour une adresse : tape-en une que le téléphone montre, et la page la compose aussitôt. La commande `veloq` accepte la même adresse avec `--phone ADDR:PORT`.
- Un réseau de travail ou d'invités qui isole les appareils les uns des autres bloque un chemin direct.
- Joindre un ordinateur à la maison depuis un téléphone en données mobiles n'a pas été mesuré, donc Veloq ne le promet pas.

## Une liaison disparue

Une liaison expire après {{fact link.idleDays}} jours sans connexion. La page demande alors un nouveau scan. Tu peux aussi retirer un navigateur sur le téléphone sous **{{label remoteLink.title}}**, et la page demandera à être liée à nouveau.

[Lier un ordinateur](../linking-a-computer/) donne les étapes.
