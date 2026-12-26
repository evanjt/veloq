---
title: Les notifications et ce qu'elles envoient
description: Quelles notifications Veloq peut publier, quelles bibliothèques peuvent en avoir, comment la phrase d'une notification est choisie, et ce qui quitte le téléphone pour en fabriquer une.
sidebar:
  order: 4
translatedFrom: b0585f916a2ec30018ccb43de0de7a857e8ac7cd
claims:
  - says: A library that is signed in to intervals.icu with OAuth gets pushes from a server, and a Garmin library has local alerts only, when the phone itself pulls an activity.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/library/capabilities.rs
  - says: A library signed in by a personal API key, a files-only library and the demo have no activity notifications.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/library/capabilities.rs
  - says: An activity the phone pulls itself is announced only when it started recently.
    proof: modules/veloqrs/rust/veloqrs/src/push/pulled.rs#ANNOUNCE_WITHIN
  - says: Each activity alerts once, and a later finding replaces the entry only while it is still in the tray, without a sound.
    proof: modules/veloqrs/rust/veloqrs/src/push/runs.rs#posts_again
  - says: The sentence is built on the phone, and the first of the achievements that holds is used.
    proof: modules/veloqrs/rust/veloqrs/src/notifications.rs#pick_highlight
  - says: A slower or faster finding against usual compares the activity's own time with its usual on that route or section and claims nothing inside a dead band.
    proof: modules/veloqrs/rust/veloqrs/src/stats/trend.rs#gap_to_usual
  - says: The usual counts only efforts within a number of days before the activity, and with fewer than three of them there is no finding.
    proof: modules/veloqrs/rust/veloqrs/src/stats/trend.rs#TREND_REACH_DAYS
  - says: A section counts as found by an activity only when it was cut within a window after the activity arrived.
    proof: modules/veloqrs/rust/veloqrs/src/notifications/pooled.rs#NEW_SECTION_WINDOW_SECS
  - says: The body is cut to a number of characters, and a place name to a smaller number.
    proof: modules/veloqrs/rust/veloqrs/src/notifications.rs#NOTIFICATION_BODY_MAX
  - says: A strength session says which muscles it worked, whatever the two switches say.
    proof: modules/veloqrs/rust/veloqrs/src/notifications.rs
  - says: A fitness step counts only when FTP rises by at least a number of watts over a trailing window, on the first activity of the day it first holds.
    proof: modules/veloqrs/rust/veloqrs/src/notifications/pooled.rs#MIN_FTP_STEP_WATTS
  - says: A second alert for one activity is posted only when it says something new.
    proof: modules/veloqrs/rust/veloqrs/src/push/runs.rs#posts_again
  - says: The server keeps the athlete id, platform and push token for a limited time, and at most a number of devices for each athlete.
    proof: oauth-proxy/src/devices.ts#DEVICE_TOKEN_TTL_SECONDS
  - says: The push carries the event type, the athlete id and the activity id, and nothing else.
    proof: oauth-proxy/src/pushMessages.ts#pushDataFor
  - says: For a phone that registered a push key, the server seals those fields under it, and the phone opens them.
    proof: modules/veloqrs/rust/veloqrs/src/push/sealed.rs#open_sealed
  - says: Once the phone has opened a sealed push, it refuses a plain activity push until it next registers.
    proof: modules/veloqrs/rust/veloqrs/src/push/sealed.rs#read_push
  - says: The phone makes the push key and keeps it in its own secure storage.
    proof: src/shared/app/pushKey.ts#ensurePushKey
  - says: The server remembers an event it has handled, so a repeat is not pushed twice.
    proof: oauth-proxy/src/webhook.ts
  - says: Fitness, wellness, achievement and settings events sync quietly and show nothing.
    proof: oauth-proxy/src/webhook.ts
  - says: On an iPhone a notification extension rewrites the plain push into the sentence.
    proof: push/ios/VeloqPushExtension/NotificationService.swift
  - says: On an iPhone signed out of Veloq the plain line stands and a tap opens the app, not the activity.
    proof: push/ios/VeloqPushExtension/NotificationService.swift#fallback
---

Une notification Veloq est construite sur le téléphone, à partir de ta propre bibliothèque, et le serveur qui la livre ne voit jamais ce qu'elle dit. Cette page liste les types, qui peut les recevoir, comment une phrase est choisie et ce qui voyage.

## Les types

| Type                             | Quand                             | Demande l'interrupteur Veloq | Serveur concerné                               |
| -------------------------------- | --------------------------------- | ---------------------------- | ---------------------------------------------- |
| Nouvelle activité                | Une activité arrive               | Oui                          | Avec OAuth intervals.icu, oui. Avec Garmin, non |
| Enregistrement en cours          | Tu enregistres                    | Seulement l'autorisation du téléphone | Non                                   |
| Enregistrement interrompu        | Android a fermé l'appli en pleine sortie | Seulement l'autorisation du téléphone | Non                             |
| Repos terminé                    | Un repos se termine dans une séance de musculation | Seulement l'autorisation du téléphone | Non                  |
| Un navigateur lié demande à se connecter | Un navigateur jumelé réveille le téléphone | Son propre déroulement | Oui, avec un identifiant opaque               |

## Quelles bibliothèques peuvent avoir des notifications d'activité

- **intervals.icu par OAuth.** Le serveur prévient le téléphone, qui peut donc être prévenu pendant que Veloq est fermé.
- **Connexion Garmin.** En local seulement : aucun jeton ne quitte le téléphone. Le téléphone annonce une activité quand il la récupère lui-même, ce qu'il fait pendant que l'appli est ouverte. Il n'interroge pas quand elle est fermée. Une activité ne compte que si elle a commencé dans les {{fact recording.pulledRideHours}} dernières heures, puisque la première récupération remonte de plusieurs mois et que ces activités sont de l'histoire, pas des nouvelles.
- **intervals.icu par clé API personnelle.** Aucune. L'appli dit : « {{label notifications.settings.requiresOAuth}} »
- **Fichiers seulement.** Aucune. « {{label notifications.settings.requiresRideSource}} »
- **Apple Santé, Health Connect.** Aucune seules. À côté d'une source qui peut notifier, une séance de santé des {{fact recording.pulledRideHours}} dernières heures est aussi annoncée, quand un lancement ou un retour dans l'appli la lit.
- **Démo.** Aucune.

## Les activer

Ouvre **{{label navigation.settings}}**, puis **{{label notifications.settings.title}}** et choisis **{{label notifications.settings.enable}}**. Avec une source qui pousse, l'avis de confidentialité vient d'abord et tu l'acceptes avec **{{label notifications.privacy.accept}}**, puis le téléphone demande sa propre autorisation. Cinq autres interrupteurs, **{{label notifications.settings.sectionPr}}**, **{{label notifications.settings.fasterThanUsual}}**, **{{label notifications.settings.fitnessMilestone}}**, **{{label notifications.settings.slowerThanUsual}}** et **{{label notifications.settings.strengthSession}}**, sont activés par défaut.

## Comment la phrase est choisie

Veloq descend cette liste pour l'activité et prend la première ligne qui s'applique. Un mot entre doubles accolades représente un nom ou une durée que Veloq remplit.

1. Un record sur un parcours nommé : « {{label notifications.activityBody.routePr}} », avec l'écart de vitesse quand il est connu.
2. Un record sur une section : « {{label notifications.activityBody.sectionPr}} ».
3. Des records sur plusieurs sections : « {{label notifications.activityBody.sectionPrMany}} ».
4. Un record sur un parcours sans nom : « {{label notifications.activityBody.routePrUnnamed}} ».
5. Un jalon de forme.
6. Plus rapide que d'habitude sur un parcours nommé : « {{label notifications.activityBody.fasterOnRoute}} ».
7. Plus rapide que d'habitude sur certaines de ses sections : « {{label notifications.activityBody.sectionSummarySlower}} ».
8. Plus lent que d'habitude sur un parcours nommé, puis sur une section nommée : « {{label notifications.activityBody.slowerOnRoute}} », « {{label notifications.activityBody.slowerOnSection}} ».
9. Une section trouvée par l'activité : « {{label notifications.activityBody.newSection}} ».
10. Sinon, le simple « {{label notifications.activityRecorded.title}} » au-dessus du nom de l'activité.

Les lignes 1 à 4 demandent que **{{label notifications.settings.sectionPr}}** soit activé, la ligne 6 et le compte des plus rapides de la ligne 7 demandent **{{label notifications.settings.fasterThanUsual}}**, la ligne 8 et le compte des plus lents de la ligne 7 demandent **{{label notifications.settings.slowerThanUsual}}**, et la ligne 9 demande **{{label notifications.settings.newSection}}**, et une ligne dont l'interrupteur est désactivé est sautée pour la suivante. La ligne des muscles d'une séance de musculation demande **{{label notifications.settings.strengthSession}}**. L'habituel sur un parcours ou une section est la médiane des trois efforts juste avant l'activité dans son sens, sans compter ceux qui ont plus de {{fact routes.trendReachDays}} jours de plus que l'activité, et le temps de l'activité est comparé à cette médiane. Avec moins de trois efforts de ce genre, il n'y a pas d'habituel, et pas de ligne à ce sujet : un écart de moins de {{fact recording.notificationUsualDeadbandPercent}} % de l'habituel, ou de moins d'une seconde, ne dit rien. La ligne 7 demande au moins une section plus rapide sur deux ou plus, donc « 0 sur 7 » n'est jamais écrit. Quand il y a de la place, le même compte suit n'importe quelle autre ligne, comme dans « {{label notifications.activityBody.sectionPr}} · {{label notifications.activityBody.sectionSummary}} ». Une section compte comme trouvée par l'activité quand le moteur l'a découpée dans les {{fact recording.newSectionMinutes}} minutes suivant l'arrivée de l'activité, et que toutes les autres activités qui la traversent étaient arrivées au moins aussi longtemps avant. Les titres sont **{{label notifications.activityPr.title}}**, **{{label notifications.activityFaster.title}}** et **{{label notifications.activityRecorded.title}}**. Le corps est coupé à {{fact recording.notificationBodyMax}} caractères, car c'est à peu près ce qu'un écran verrouillé Android affiche avant de replier la ligne, et un nom de parcours ou de section à l'intérieur à {{fact recording.notificationPlaceMax}}, ou moins quand le corps déborderait autrement. Avec la correspondance des parcours désactivée, il n'y a aucune ligne de parcours ni de section.

Une séance de musculation dit **{{label notifications.activityBody.strengthMuscles}}** quoi que disent les deux interrupteurs.

### Les jalons

- **La FTP** compte quand elle a augmenté d'au moins {{fact recording.notificationFtpWatts}} W (la valeur par défaut, qui peut être changée) sur les trente derniers jours. Elle est annoncée une seule fois, sur la première activité du jour où la hausse se vérifie pour la première fois, donc la deuxième activité d'une journée ne la répète pas.
- **L'allure en course et en natation** compte le jour dont la lecture a amélioré la tendance, au-delà de la zone neutre du tableau de tendance. Là encore, seule la première course ou la première nage du jour peut la porter.

### Une seule alerte par activité

Chaque activité n'alerte qu'une fois. Sur Android, si Veloq trouve du nouveau, comme un record découvert après la publication de l'entrée simple, il modifie l'entrée tant qu'elle est encore dans ton tiroir, sans son. Une entrée identique n'est jamais publiée deux fois, donc une entrée écartée ne revient pas. Sur iPhone, ce que fait une entrée écartée quand du nouveau apparaît n'est pas encore vérifié, donc cette page ne promet rien à ce sujet.

## Ce qui quitte le téléphone

{{diagram alert-is-posted}}

Pour une bibliothèque qui reçoit des push, le téléphone donne au serveur un **jeton push, sa plateforme, l'identifiant de l'athlète et une clé push**, une clé aléatoire que le téléphone crée une fois et garde dans son propre stockage sécurisé. Le serveur les conserve {{fact recording.deviceTokenDays}} jours, les renouvelle une fois la moitié de ce temps écoulée, à l'ouverture de l'appli, et garde au plus {{fact recording.devicesPerAthlete}} appareils par athlète.

Quand intervals.icu informe le serveur d'une activité, le serveur envoie au téléphone le nom de l'événement, l'identifiant de l'athlète et l'identifiant de l'activité, scellés sous la clé push du téléphone avec l'heure d'envoi, et sur iPhone avec le titre et le corps de la ligne simple. Le message passe par Expo, puis par Apple ou Google, qui voient qu'un message a été envoyé, son heure et sa taille, mais pas à qui il est destiné ni quelle activité. Le serveur détient la clé, donc les identifiants sont cachés aux sociétés qui livrent le message, mais pas au serveur. Un téléphone dont la version n'envoyait pas de clé reçoit les champs non scellés. Le serveur se souvient quelques minutes d'un événement qu'il a traité, donc une répétition n'est pas poussée deux fois. **La phrase n'est jamais sur le serveur.**

Le téléphone ouvre lui-même les champs scellés. Un message qui ne s'ouvre pas avec sa clé n'est pas pris en compte : Android ne publie rien pour lui, et un iPhone affiche la ligne simple du serveur sans rien récupérer et sans activité à ouvrir. Une fois que le téléphone a ouvert un push scellé, un push qui arrive avec les identifiants non scellés est traité de la même façon, puisque n'importe qui détenant le jeton push et l'identifiant de l'athlète pourrait en envoyer un. Cela dure jusqu'à ce que le téléphone se réenregistre auprès du serveur, donc un serveur qui a perdu la clé ne laisse pas le téléphone muet.

- **iPhone.** Le serveur envoie un simple « Activity Recorded », et une extension de notification sur le téléphone ouvre les champs scellés et le réécrit en la phrase, ce qui est possible même après avoir forcé la fermeture de l'appli. Si la réécriture échoue, la ligne simple reste. Un téléphone redémarré et pas encore déverrouillé ne peut pas lire sa clé push, donc il affiche la ligne simple. Sur un téléphone déconnecté de Veloq, la ligne simple est publiée sans l'activité qu'elle nomme, donc un appui ouvre l'appli et non une activité que la bibliothèque ne contient pas.
- **Android.** Un push silencieux réveille un worker, qui construit le texte. Un enregistrement fait par une version plus ancienne, sans identifiant, reçoit à la place un push visible. Après un arrêt forcé, Android ne livre rien tant que l'appli n'est pas rouverte.
- **Les événements de forme, de bien-être, de succès et de réglages** se synchronisent discrètement et n'affichent rien.
- **Désactiver les notifications** supprime le jeton. Si le serveur est injoignable, l'appli le dit, et l'enregistrement expire de toute façon après {{fact recording.deviceTokenDays}} jours.

Le téléphone demande aussi un jeton push à Expo. Veloq n'a pas encore vérifié le côté iPhone de bout en bout, et un iPhone peut afficher deux entrées pour un seul envoi.
