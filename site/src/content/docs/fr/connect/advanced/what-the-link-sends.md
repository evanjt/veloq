---
title: Ce que la liaison envoie
description: Ce qui passe entre ton téléphone et un ordinateur, ce que chaque assistant du chemin peut voir, et ce qu'un appareil lié a le droit de faire.
sidebar:
  order: 3
translatedFrom: 7e0fb78b2964c69974f6a7bcf57173cd8b5d26b0
claims:
  - says: Pairing proofs are an HMAC-SHA256 under the invitation's secret over the role and both certificate fingerprints, and each end then holds the other's fingerprint.
    proof: modules/veloqrs/rust/veloq-link/src/pairing.rs#proof
  - says: The relay's rooms hold two peers, take only offer, answer, ice and bye messages, and cap a message and the number a peer may send.
    proof: oauth-proxy/src/link/room.ts#SETUP_TYPES
  - says: A third peer joining a room pushes out the oldest.
    proof: oauth-proxy/src/link/room.ts#MAX_PEERS
  - says: A wake is a push the phone can answer for a few seconds, and the worker allows two quiet wakes a minute, six an hour and one visible wake a day for each link.
    proof: oauth-proxy/src/link/wake.ts#WAKE_LIMITS
  - says: A push waits at most a minute for the phone.
    proof: oauth-proxy/src/link/wake.ts#PUSH_TTL_SECS
  - says: The visible wake on an iPhone carries a fixed text and no device name or data.
    proof: oauth-proxy/src/link/wake.ts
  - says: The page's content security policy lets it talk to itself, the helper server and the map and elevation tile hosts.
    proof: web/connect/index.html
  - says: The country shown beside a connection is looked up on the phone from a table inside the app, so nothing is sent to an outside lookup, and it is approximate.
    proof: modules/veloqrs/rust/veloqrs/src/remote/country.rs
  - says: A connection holds sixteen asks outstanding and answers busy to more.
    proof: modules/veloqrs/rust/veloq-link/src/request.rs#MAX_OUTSTANDING
  - says: Reading is always given, and the right to edit, to import and to delete are each a switch on the phone, with deleting starting off.
    proof: src/features/settings/components/PairingAskSheet.tsx
  - says: No method deletes an activity.
    proof: web/connect/methods.json
  - says: The phone writes only when Veloq is in front of the athlete, and a write while the phone is locked answers that the phone is locked.
    proof: modules/veloqrs/rust/veloqrs/src/remote/service.rs
---

Connect n'a aucun serveur qui détienne ta bibliothèque. La page, la commande `veloq` et le paquet Python parlent chacun à ton téléphone par un seul canal chiffré entre les deux appareils. Cette page liste ce qui intervient d'autre et ce que chaque élément peut voir.

{{diagram linking-a-computer}}

## Mettre la liaison en place

L'ordinateur montre une invitation, un code QR qui dure {{fact link.pairingSeconds}} secondes. Ton téléphone le scanne, et te demande ce que l'appareil peut faire avant que quoi que ce soit soit partagé.

Les deux côtés prouvent ensuite qu'ils détiennent le secret de l'invitation. Chaque preuve est un HMAC-SHA256 sous ce secret, calculé sur le rôle de l'émetteur et les deux empreintes de certificat, donc une preuve faite pour un côté ne passe jamais pour celle de l'autre. Chaque bout garde ensuite l'empreinte de l'autre et refuse un certificat qui ne correspond pas, donc un inconnu au relais ne peut prendre la place d'aucun des deux. Un code saisi est plus faible qu'un code QR, dont le secret est fait de 32 octets aléatoires que le relais ne voit jamais : le code a 60 bits, et le relais connaît la salle qu'il désigne, donc chaque essai est rendu coûteux en étirant le code avec Argon2id avant d'en tirer la salle et le secret. Un relais qui retrouve un code peut encore prendre la place de l'un ou l'autre bout pour cet appairage.

Le secret est consommé dès son premier usage, preuve bonne ou mauvaise. Une liaison dure ensuite {{fact link.idleDays}} jours après sa dernière connexion, et chaque connexion la renouvelle.

## Qui voit quoi

| Assistant | Ce qu'il voit | Ce qu'il ne voit jamais |
|---|---|---|
| La salle du relais, à `{{fact hosts.relay}}` | L'offre, la réponse, les candidats de connexion et un au revoir, et les adresses des deux bouts tant que la salle est ouverte | Aucune donnée de bibliothèque. Le canal est chiffré entre les deux appareils |
| L'enregistrement de réveil | La clé de réveil, le jeton de notification du téléphone, sa plateforme, une expiration et l'heure des réveils récents | Les noms, les activités, qui tu es |
| Le service de notifications | Qu'un réveil a été envoyé, et sur un iPhone le texte fixe « A linked browser is asking to connect » | Un nom d'appareil ou une donnée quelconque |
| Le serveur STUN, `{{fact hosts.stun}}` | Une recherche d'adresse | Rien d'autre |
| `veloq.fit` | Qu'une page statique a été récupérée. Il fournit aussi le code de la page à chaque visite | Rien de ce qui passe par la liaison, sauf si l'hôte est piraté : il écrit le code qui lit la bibliothèque |

La page à `veloq.fit/connect` est construite à partir d'une version et vérifiée chaque jour. Chaque déploiement écrit une liste signée du SHA-256 de chaque fichier, et une tâche quotidienne relit la page en ligne et échoue à la moindre différence. Cela repère une page modifiée. Cela n'en empêche pas une, et cela rate une page servie à un seul navigateur. Pour ne pas faire confiance à l'hôte du tout, lance `veloq connect`, qui sert la page depuis ton propre ordinateur.

La salle contient deux pairs, et un troisième qui arrive pousse dehors le plus ancien. Elle prend quatre sortes de messages, plafonne la taille d'un message et le nombre que chaque pair peut envoyer, et se ferme après dix minutes, donc elle ne peut pas servir de tuyau pour autre chose.

La politique de sécurité du contenu de la page ne lui laisse joindre qu'elle-même, le serveur d'assistance et les hôtes de tuiles de carte et d'altitude, et rien d'autre.

Un téléphone et un ordinateur sur un même réseau peuvent se connecter sans le relais du tout, et la connexion indique alors **{{label connectPage.connection.pathDirect}}**. À travers internet, elle indique **{{label connectPage.connection.pathInternet}}**. Une connexion que le relais a présentée dit qu'elle a été mise en place par **{{label connectPage.connection.setUpRelay}}**, quel que soit le chemin qu'elle emprunte ensuite. Le relais ne fait passer que la mise en place : **{{label remoteLink.howRelay}}** Il n'y a aucun relais de données, donc si les deux appareils ne peuvent pas former un chemin direct, la liaison ne marche pas.

## Réveiller le téléphone

Un navigateur lié garde sa propre copie et peut demander au téléphone d'envoyer ce qui a changé même quand Veloq n'est pas ouvert. C'est une notification push, et le worker détient la clé de réveil et le jeton de notification du téléphone aussi longtemps que dure la liaison. Il limite une liaison à deux réveils discrets par minute et six par heure, et un réveil visible, une notification sur laquelle tu appuies, par jour. Une notification attend au plus une minute le téléphone.

Le téléphone répond quelques secondes, et ne fait que lire. Les écritures demandent Veloq devant toi, puisqu'un changement par la liaison doit être un changement que tu peux voir. Une écriture pendant que le téléphone est verrouillé est refusée, et la page dit d'ouvrir Veloq sur ton téléphone. Tant qu'un ordinateur est connecté, l'écran du téléphone reste allumé.

## Ce qu'un appareil lié peut faire

Chaque liaison a quatre droits, fixés sur le téléphone à sa création et changés ensuite dans **{{label remoteLink.title}}**. La lecture est toujours accordée. Modifier, importer et supprimer sont des interrupteurs, et supprimer démarre éteint.

| Droit | Lui permet de |
|---|---|
| Read | Lire la bibliothèque et l'exporter, et mettre fin à sa propre liaison |
| Edit | Renommer, exclure et changer les réglages et les sections |
| Import | Faire entrer des fichiers d'activité |
| Delete | Supprimer des sections, des étiquettes et des séances de renforcement |

Aucune méthode ne supprime une activité, quels que soient les droits. L'ensemble des méthodes est celui des {{fact link.methodCount}} que liste [la référence d'API de la liaison](/api/), au protocole {{fact link.protocol}}.

Une connexion tient seize demandes à la fois et répond **busy** aux suivantes, et chaque liste se lit une page à la fois.

Le pays à côté de chaque connexion sur le téléphone est déduit d'une table intégrée à l'appli, donc aucun service extérieur n'est interrogé, et il est approximatif : il indique où un bloc d'adresses a été attribué en premier.
