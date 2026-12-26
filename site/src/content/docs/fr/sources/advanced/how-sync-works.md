---
title: Comment fonctionne la synchronisation
description: Ce que chaque source récupère, jusqu'où elle remonte, à quelle fréquence elle redemande, et ce qui l'arrête.
sidebar:
  order: 2
translatedFrom: cb6dcabe7bee9e606a2781807bbced5aa6d26ea7
claims:
  - says: The calendar step reads a window around today in full on every sync and an index of the whole calendar once a day.
    proof: modules/veloqrs/rust/veloqrs/src/net/sync/calendar.rs#CALENDAR_DAYS_ON
  - says: The intervals.icu sync pulls a window of activities that starts at the default range, and an ask for an older window widens it.
    proof: modules/veloqrs/rust/veloqrs/src/net/sync/steps.rs#ACTIVITY_DAYS
  - says: Wellness is asked in requests of one length, back to the oldest stored activity.
    proof: modules/veloqrs/rust/veloqrs/src/net/sync/steps.rs#WELLNESS_DAYS
  - says: The five newest activities are made ready first, with their detail, tracks and intervals, so they open with no network.
    proof: modules/veloqrs/rust/veloqrs/src/net/sync/windows.rs#ready_newest_activities
  - says: Each sync step is independent, so one failing endpoint does not cost the others their data, and a 401 ends the whole run.
    proof: modules/veloqrs/rust/veloqrs/src/net/sync/steps.rs#perform_sync_from
  - says: An offline device sends nothing, and a refusal's cooldown defers the sync until it lifts.
    proof: modules/veloqrs/rust/veloqrs/src/net/sync/manager.rs#sync_hold
  - says: A pull to refresh may start a sync that is otherwise waiting out its own spent allowance, but not one waiting out a refusal's cooldown.
    proof: modules/veloqrs/rust/veloqrs/src/net/sync/manager.rs#sync_hold
  - says: A body the server answers 404 or 410 for is not asked for again until the app next starts.
    proof: modules/veloqrs/rust/veloqrs/src/net/sync/windows.rs#KNOWN_ABSENT_BODIES
  - says: Garmin is asked for the activities since a stored day, looking back over an overlap, and downloads only the originals the device does not already hold.
    proof: modules/veloqrs/rust/veloqrs/src/net/garmin/pull.rs#OVERLAP_DAYS
  - says: A Garmin backfill walks back a month at a time to the oldest activity and keeps the month it has finished, so a stop resumes at the next one.
    proof: modules/veloqrs/rust/veloqrs/src/net/garmin/pull.rs#CURSOR
  - says: Every pass asks Garmin for wellness from the trailing week, or from the newest day a pass stored a figure for when that is further back, reaching no more than a year back. A gap left by time away is asked for on the next pass.
    proof: modules/veloqrs/rust/veloqrs/src/net/garmin/pull.rs#WELLNESS_WATERMARK
  - says: Garmin wellness is also walked a year further back each pass until two years in a row answer empty or the oldest activity's day is reached.
    proof: modules/veloqrs/rust/veloqrs/src/net/garmin/pull.rs#WELLNESS_EMPTY_YEARS_TO_STOP
  - says: A background check lists only Garmin's last local days, downloads and announces the activities the library lacks, and moves no watermark, cursor or failure count.
    proof: modules/veloqrs/rust/veloqrs/src/net/garmin/pull.rs#LIGHT_CHECK_DAYS
  - says: An activity typed in on Garmin has no file, so it is stored from its list entry without a download, and a held Garmin activity takes the name and sport Garmin lists for it unless you edited them in Veloq. A deletion on Garmin is not followed.
    proof: modules/veloqrs/rust/veloqrs/src/net/garmin/ingest.rs#follow_listed_into
  - says: A Garmin pass stops after five downloads in a row fail.
    proof: modules/veloqrs/rust/veloqrs/src/net/garmin/pull.rs#FAILURES_TO_STOP
  - says: Garmin's own pace and refusals are kept by one lane, and a refusal makes the pass wait the hold out and go on.
    proof: modules/veloqrs/rust/veloqrs/src/net/garmin/pull.rs#WAIT_STEP
  - says: A recording is queued for upload to intervals.icu, retried automatically with a doubling wait that has a cap, then parked as failed and kept.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/ride_uploads.rs#MAX_AUTO_RETRIES
  - says: Removing a source disables it and stamps it, and the activities and figures it brought stay.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/library/sources.rs
---

Chaque source apporte ses données à sa façon. Aucune n'a besoin d'un serveur propre à Veloq : le téléphone interroge la source et garde la réponse.

## intervals.icu

Une synchronisation tourne sur le téléphone et rend compte par un état que l'appli lit. Elle a des étapes, et chacune est indépendante : si une requête échoue, les autres stockent quand même ce qu'elles ont reçu. Un refus de ta connexion met fin à l'exécution, puisqu'aucune étape suivante ne pourrait réussir.

L'étape des activités récupère les {{fact sync.activityDays}} derniers jours par défaut, et demander une période plus ancienne élargit la fenêtre. Le bien-être arrive par requêtes de {{fact sync.wellnessDays}} jours, et remonte jusqu'à ton activité stockée la plus ancienne.

L'étape du calendrier lit {{fact sync.calendarDaysBack}} jours en arrière et {{fact sync.calendarDaysOn}} jours en avant, en détail, à chaque synchronisation, pour qu'un appariement ou une modification faits sur intervals.icu arrivent sur le téléphone. Une fois par jour, ou quand tu actualises le calendrier, un index plus léger de tout le calendrier trouve les événements hors de cette fenêtre. Un événement disparu est gardé, et n'est plus dessiné à venir. Avec **{{label planExchange.switch}}** activé, une passe envoie ensuite ce qui est dû et relit ce qui a changé. Voir [échanger les plans](../../exchanging-plans/).

Les cinq activités les plus récentes sont préparées en premier, avec leur détail, leur tracé et leurs intervalles, pour que tu puisses ouvrir n'importe laquelle sans réseau dès que le premier écran s'affiche.

### Quand une synchronisation attend

- Sans réseau, rien n'est envoyé. C'est le retour de la connexion qui relance.
- Après un refus du service, la synchronisation attend la fin de son délai d'attente.
- Quand une synchronisation a épuisé sa propre réserve de requêtes, un redémarrage ne la relance pas plus tôt, car elle s'arrêterait au même endroit. Un tirage pour actualiser, lui, la relance.
- Un contenu que le service dit inexistant, par un 404 ou un 410, est redemandé une fois à chaque démarrage de l'appli, pas à chaque synchronisation.

## Garmin

Une clé Garmin récupère les activités sur le téléphone par passes. Une passe demande les activités depuis le dernier jour listé, et remonte de {{fact garmin.overlapDays}} jours de plus, parce qu'une activité peut être envoyée des jours après avoir été faite. Une activité que le téléphone détient déjà n'est pas retéléchargée.

La première passe liste {{fact garmin.firstWindowDays}} jours. Derrière, un rattrapage remonte un mois à la fois jusqu'à ton activité la plus ancienne. Il garde le mois terminé, donc si l'appli est arrêtée, la passe suivante repart au mois d'après, et un mois resté à moitié est listé de nouveau en sautant les activités déjà stockées.

Une activité saisie à la main dans l'appli de Garmin n'a pas de fichier à télécharger, donc elle est stockée d'après l'entrée que Garmin liste pour elle : son nom, son sport, son départ, sa durée et sa distance. Chaque passe lit aussi le nom et le sport que Garmin liste pour les activités qu'elle détient, et suit un renommage ou un changement de sport fait là-bas, sauf pour un nom ou un sport que tu as modifié dans Veloq. Une activité supprimée sur Garmin reste dans la bibliothèque, puisqu'une passe ne retire jamais une activité parce qu'elle manque à une liste, et une modification faite sur une activité plus ancienne que les jours listés par une passe n'est pas suivie.

Une passe s'arrête quand cinq téléchargements de suite échouent, car Garmin répond alors par des erreurs. Une activité dont l'original ne se télécharge jamais ou ne se décode jamais est réessayée aux passes suivantes, puis abandonnée après {{fact garmin.skipsToGiveUp}}. Quand Garmin refuse une requête, la passe attend la fin du blocage et continue.

Avec **{{label experimental.garminBackgroundCheck.title}}** activée, les notifications activées et une clé Garmin en main, un réveil en arrière-plan lance une vérification plus légère à la place d'une passe. Elle ne liste que les derniers jours locaux de Garmin, télécharge l'original de chaque activité que la bibliothèque n'a pas et qui est encore une nouveauté, la stocke et l'annonce. Elle ne fait aucun rattrapage, ne demande aucun bien-être, et ne déplace ni le repère, ni le curseur du rattrapage, ni le compte de passes échouées d'une activité, donc la passe complète suivante retrouve les mêmes activités déjà détenues et reprend là où elle en était. Une vérification qui tombe sur un blocage de Garmin n'envoie rien.

Le bien-être vient de Garmin quelle que soit l'autre source qui sert la bibliothèque. Chaque passe redemande les {{fact garmin.wellnessTrailingDays}} derniers jours, parce que Garmin remplit la VRC et le sommeil d'une nuit le matin d'après. Chaque passe remonte aussi d'une année de plus, jusqu'à ce que deux années de suite répondent vide ou que le jour de ton activité la plus ancienne soit atteint. La source qu'un jour affiche se décide à part, dans [quel chiffre l'emporte](../which-figure-wins/).

## Fichiers importés

Un fichier n'a pas d'amont, donc il n'y a rien à synchroniser : un fichier est stocké quand tu l'importes.

## Enregistrements en partance

Une activité que tu enregistres peut être envoyée à intervals.icu. Elle est mise en file, et un envoi échoué est réessayé tout seul. L'attente double après chaque tentative à partir d'une base de {{fact uploads.firstRetrySeconds}} secondes, et plafonne à {{fact uploads.longestWaitMinutes}} minutes. Après {{fact uploads.automaticRetries}} tentatives automatiques, l'envoi est mis de côté comme échoué et attend que tu t'en occupes. Un envoi échoué ne fait jamais perdre l'enregistrement.

## Retirer une source

Retirer une source l'empêche d'ajouter quoi que ce soit. Cela ne supprime pas ce qu'elle a apporté : les activités et les chiffres restent dans la bibliothèque, et rajouter la source réutilise la même ligne. Ses derniers seuils, son poids et les détails de son profil restent aussi stockés, et ne répondent que lorsqu'aucune source connectée et aucun jour de bien-être ne donne le chiffre. Rajouter la source les remet en première place.
