---
title: Quel chiffre l'emporte
description: Ce qui se passe quand deux sources détiennent la même activité, ou le sommeil, le poids ou la fréquence cardiaque du même jour.
sidebar:
  order: 1
translatedFrom: 4a44b0d06651a3d5a0df3182cefefee19b6ef15c
claims:
  - says: An activity from a second source joins the row that already holds it, found by its source's own reference first.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/ride_sources.rs
  - says: Otherwise a file carrying both a recording device's serial number and creation time joins the row with the same pair.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/ride_identity.rs#existing_ride_for
  - says: Failing that, an activity joins the row with the same sport that started within the tolerance, a sport the file could not name matches any, and an exact sport is tried first.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/ride_identity.rs#existing_ride_for
  - says: For a lift, one side of which this phone recorded, two lifts are one workout when they run at once for at least half of the shorter, even when their starts are apart.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/ride_identity.rs#overlapping_lift_for
  - says: Garmin and intervals.icu each name an activity once, so a row that holds one of their activities does not take a second from the same source.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/ride_door.rs#exclusive
  - says: When more than one row fits, nothing is linked and the activity is stored as a row of its own.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/ride_identity.rs#Ambiguous
  - says: Each part of an activity is stamped with the source that last wrote it, and the parts are the points, the sample series, the laps, the figures, the zones, the intervals.icu figures and the exercise sets.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/ride_parts.rs#stamp
  - says: A source that joins a row adds its reference to it, and each part it gives is stamped with it, while a part it does not give keeps the source that gave it.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/ride_parts.rs#stamp
  - says: A phone lift paired by hand with a recording of the same day becomes one row, and the phone's session, sets and sources move onto it, with its file kept beside the other.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/lift_pairing.rs#pair_lift
  - says: A pairing made by hand is held by the row's sources, which are asked before anything else, so a later sync finds the pair rather than undoing it.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/ride_door.rs#held
  - says: A phone recording of a lift that the athlete parted from its pair is never paired again by Veloq, from either side.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/lift_pairing.rs#holds_parted
  - says: The phone's own upload of a lift is that lift's copy on intervals.icu, so it is not a second workout beside the watch's copy.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/lift_pairing.rs#own_lift_upload
  - says: A source that stops serving an activity is marked gone, not deleted.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/ride_sources.rs
  - says: A wellness day resolves group by group, and the first source in the order that holds any value of the group gives the whole group.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/wellness_resolve.rs#PRECEDENCE
  - says: Fitness, fatigue, ramp rate and eFTP come from intervals.icu alone, and are blank without it.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/wellness_resolve.rs#LOCAL_LAST
  - says: HRV, resting heart rate, sleep, steps, VO2 max, weight and body fat are tried in intervals.icu, Garmin, Health Connect, Apple Health, then imported files.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/wellness_resolve.rs#DEVICES
  - says: An account export's daily summaries, sleep, HRV, weighings and VO2 max are stored as imported files' wellness, one day at a time.
    proof: modules/veloqrs/rust/veloq-import/src/wellness.rs#read
  - says: The watch's own monitoring, sleep, HRV and weight files in an account export fill the days and figures its JSON lacks, and the JSON leads on a day both hold.
    proof: modules/veloqrs/rust/veloq-import/src/wellness.rs#into_days
  - says: Soreness, fatigue, stress, mood and motivation come from intervals.icu alone.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/wellness_resolve.rs#SelfReport
  - says: Your connector order puts the connectors you list first, and leaves the rest after them in the default order.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/wellness_resolve.rs#from_connectors
  - says: Taking wellness from one connector only gives that connector's rows alone.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/wellness_resolve.rs#from_connectors
  - says: The order is shown when two or more connectors are held, and changing it resolves every wellness day again.
    proof: src/features/settings/components/WellnessConnectorOrder.tsx#WellnessConnectorOrder
---

Une bibliothèque garde chaque activité une seule fois, quelle que soit son arrivée, sauf si une source nomme une activité qui lui est propre. Elle garde aussi les chiffres de chaque jour une seule fois, même si plusieurs sources les rapportent. Cette page dit comment Veloq décide ce qui est quoi, et ce qui reste en double.

## Une activité, plusieurs sources

Une activité peut t'arriver d'intervals.icu, d'une clé Garmin, d'un fichier et d'un enregistrement fait sur ce téléphone. Avant de stocker une activité venue de l'une d'elles, Veloq demande si la bibliothèque la détient déjà.

{{diagram ride-from-several-sources}}

Deux choses tranchent la question, au-delà de la référence qu'une source donne à sa propre activité :

- Un fichier écrit par un appareil porte le numéro de série de l'appareil et l'heure de création du fichier. Si une activité stockée a la même paire, c'est une seule activité. C'est ainsi que le fichier d'un compteur et une copie de ce fichier se retrouvent.
- Sinon, le départ et le sport décident. Deux départs comptent pour un seul à moins de {{fact rides.sameStartSeconds}} secondes l'un de l'autre. Un fichier qui ne peut pas nommer son sport correspond à n'importe quel sport, mais une correspondance sur un sport exact est essayée en premier. Pour une séance de muscu enregistrée par ce téléphone, la durée pendant laquelle elle a tourné est essayée ensuite, comme le dit la section suivante.

Quand plusieurs activités stockées conviennent, Veloq ne lie rien et stocke l'activité sur une ligne à part.

Une activité qui rejoint une ligne note que cette source la détient. Si la source cesse ensuite de la servir, la note est marquée comme disparue et l'activité reste.

## Les séances de muscu, appariées par leur durée

Une montre et un enregistrement du téléphone pour une même séance de force démarrent souvent à quelques minutes d'écart, parce que le second est lancé après le premier. Donc quand un des côtés est une séance enregistrée par ce téléphone, Veloq essaie d'abord la règle du départ et, si elle ne trouve aucune ligne, celle-ci : deux séances ne forment qu'un entraînement quand elles tournent en même temps pendant au moins la moitié de la plus courte.

La règle couvre les séances de force, et tout entraînement sans tracé qui relève de la famille de la force. Elle ne couvre pas les séances d'endurance, puisque deux séances peuvent se chevaucher sans n'en faire qu'une, donc elles gardent la seule règle du départ. Comme pour la règle du départ, quand plusieurs séances stockées conviennent, rien n'est lié.

Une paire que Veloq ne trouve pas pour toi peut se faire à la main, depuis la page de la séance. La page [séances de musculation](../../../recording/strength-workouts/) donne les étapes.

## Ce qui reste en double

Garmin et intervals.icu nomment chacun une activité une seule fois. Donc quand une ligne détient déjà une activité de l'une d'elles, une seconde activité de la même source est une autre activité, et garde sa propre ligne. Un fichier, un enregistrement du téléphone et une séance de santé ne nomment pas une activité une seule fois, donc deux fichiers d'une même activité partagent une ligne.

L'envoi que fait le téléphone d'une séance vers intervals.icu est la copie de cette séance, pas un second entraînement à côté de la copie de la montre. Un enregistrement du téléphone que l'athlète a séparé de sa paire n'est plus jamais apparié par Veloq, d'aucun côté, jusqu'à ce que l'athlète le réapparie à la main.

## Quelle source a donné quelle partie

Une activité n'est pas une seule chose. La ligne garde, pour chaque partie, la source qui l'a donnée : les points stockés, les séries d'échantillons (fréquence cardiaque, puissance et le reste), les tours, les chiffres calculés, le temps dans chaque zone, les chiffres servis par intervals.icu, et les séries d'exercices. Une partie porte la source qui l'a écrite en dernier. Quand la même source la réécrit, rien ne change.

Une source qui rejoint une ligne y ajoute sa propre référence. Les parties qu'elle donne sont marquées de cette source, et une partie qu'elle ne donne pas garde la source qui l'a donnée.

## Un jour, plusieurs sources

Un jour de bien-être peut contenir des chiffres d'intervals.icu, de Garmin, de Health Connect, d'Apple Health et de fichiers importés. Le jour affiche chaque **groupe** de chiffres depuis une seule source :

| Groupe | Essayé dans cet ordre |
|---|---|
| Forme, fatigue, rythme de progression et eFTP | {{label sources.kind.intervals}} seulement, vide sans lui |
| VRC, fréquence cardiaque au repos, sommeil, pas, VO2 max, poids, masse grasse | {{label sources.kind.intervals}}, {{label sources.kind.garmin}}, {{label sources.kind.healthConnect}}, {{label sources.kind.appleHealth}}, {{label sources.kind.files}} |
| Courbatures, fatigue, stress, humeur, motivation | {{label sources.kind.intervals}} seulement |

{{diagram wellness-day-resolves}}

Les fichiers importés passent en dernier parce que rien ne les rafraîchit. Un export de compte apporte tes anciens jours, depuis ses résumés et depuis les fichiers de sommeil, de VRC, de suivi et de poids de la montre, et toute source en direct reste prioritaire sur un jour que les deux détiennent.

La première source de la liste qui détient une valeur du groupe donne tout le groupe. Une durée de sommeil et un score de sommeil ne viennent donc jamais de sources différentes, et une VRC garde la méthode de la ligne dont elle vient.

## Changer l'ordre

Avec deux sources connectées ou plus, la page du compte les liste et montre **{{label sources.wellnessOrder.title}}**. {{label sources.wellnessOrder.rule}}

{{gallery sources-list two-sources}}

{{gallery wellness-connector-order two-connectors}}

L'ordre que tu fixes s'applique à chaque groupe que ce connecteur sert. Un connecteur que tu laisses hors de la liste suit les connecteurs listés dans l'ordre par défaut. Régler **{{label sources.wellnessOrder.useFrom}}** sur un seul connecteur va plus loin pour les chiffres mesurés : la VRC, la fréquence cardiaque au repos, le sommeil, les pas, la VO2 max, le poids et la masse grasse viennent alors des seules lignes de ce connecteur, et n'affichent aucune valeur un jour où il n'en détient pas. La forme, la fatigue, le rythme de progression, l'eFTP et les scores de ressenti ne changent pas. Les chiffres que détiennent les autres sources sont masqués, pas supprimés.

Changer l'ordre met à jour chaque jour de bien-être, et l'appli le dit pendant qu'elle le fait.
