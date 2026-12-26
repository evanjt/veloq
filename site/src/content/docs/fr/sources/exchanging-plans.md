---
title: Échanger les plans avec intervals.icu
description: Ce que Veloq reçoit de ton calendrier intervals.icu, ce que tu peux y modifier, ce qui est envoyé, ce qui reste dans Veloq et ce qui se perd.
sidebar:
  order: 3
translatedFrom: 3e54ac73ef3ece8f09cdcee047d1671f99b2c592
claims:
  - says: The calendar is read whole, every kind of event, and an event that has gone from intervals.icu stops being drawn ahead and keeps its body.
    proof: modules/veloqrs/rust/veloqrs/src/net/sync/calendar.rs#CALENDAR_DAYS_ON
  - says: Each event kind has one place in Veloq, and the kinds with no editing stay as received.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/calendar.rs
  - says: A received event can be moved, changed or hidden in Veloq only, and the original is kept.
    proof: src/features/plan/lib/standIn.ts#standInChangeCommand
  - says: Nothing is sent to intervals.icu until Keep my plan in step is turned on, and a personal API key holds the permissions already.
    proof: src/features/settings/components/PlanExchangeGroup.tsx
  - says: A send writes the category, the days and start time, the sport, the name, the description with its steps, the time and the distance, and the week flag for a week's note.
    proof: modules/veloqrs/rust/veloqrs/src/net/intervals/connector.rs#CARRIED
  - says: A send names each of the athlete's own entries by an id of its own, so one entry is never made twice.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/plan_links.rs#external_id_of
  - says: An edit made with the switch on sends only the fields that changed, and the rest of the event is left alone.
    proof: modules/veloqrs/rust/veloqrs/src/net/intervals/connector.rs
  - says: Sign-in asks for read permission on activities, wellness, the calendar and settings, and calendar writing and activity writing are asked together, on the switch's own tap.
    proof: src/features/auth/constants.ts
  - says: With the calendar refused the switch stays off, and with activity writing refused entries still go while pairings stay in Veloq.
    proof: src/features/settings/components/PlanExchangeGroup.tsx
  - says: A pairing is sent only when its entry is on intervals.icu and its activity is there.
    proof: modules/veloqrs/rust/veloqrs/src/net/exchange.rs
  - says: Both sides can change an entry, different fields are merged, and when both changed the same field the other side's words are held until you answer.
    proof: modules/veloqrs/rust/veloqrs/src/net/exchange.rs
  - says: A change made only in Veloq, or an entry that is past, paired or locked there, is never overwritten by a pass.
    proof: modules/veloqrs/rust/veloqrs/src/net/exchange.rs
  - says: Deleting a received event on intervals.icu asks first, says it cannot be put back there, and waits out the Undo before it is sent.
    proof: modules/veloqrs/rust/veloqrs/src/net/exchange.rs#UNDO_SECONDS
  - says: More than the brake of events found gone from intervals.icu in one pass are not applied, and one item in the notification panel asks.
    proof: modules/veloqrs/rust/veloqrs/src/net/exchange.rs#BRAKE
  - says: A day takes at most the day limit of entries, and entries past it are refused with the reason.
    proof: modules/veloqrs/rust/veloqrs/src/net/exchange.rs#DAY_LIMIT
  - says: An event gone from intervals.icu that Veloq holds shows No longer on intervals.icu, and its entry stays.
    proof: src/i18n/locales/en-GB.json#goneUndated
  - says: Turning the switch off leaves what was sent there, or removes the events Veloq made, by id alone, and keeps every entry in Veloq.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/plan_links/switch.rs#turn_off_and_remove
  - says: The switch names the account it sends to, so a restore, a new library or another account starts with it off and nothing sent.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/setting_class.rs
  - says: A link a backup carries comes back unconfirmed and unasked, so the first pass after a restore changes no event on intervals.icu.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/plan_links.rs#place
  - says: A pairing you remove in Veloq stays removed in Veloq and is not undone on intervals.icu until the value that unpairs is measured.
    proof: modules/veloqrs/rust/veloqrs/src/net/exchange.rs
  - says: A recording started from a received workout carries that workout's number with its upload whatever the switch says.
    proof: modules/veloqrs/rust/veloqrs/src/net/intervals/endpoints.rs
---

Un compte intervals.icu a un calendrier. Veloq le lit en entier, le garde sur le téléphone et l'affiche à côté de ton propre plan. Envoyer tes propres entrées vers ce calendrier est une étape à part. Elle est désactivée, et rien ne quitte le téléphone vers le calendrier tant que tu ne l'actives pas.

## Ce qui est reçu

Chaque événement du calendrier est reçu, de tout type, et il est gardé en entier. Une synchronisation courante lit {{fact sync.calendarDaysBack}} jours en arrière et {{fact sync.calendarDaysOn}} jours en avant, en détail. Une fois par jour, elle lit aussi un index de tout le calendrier, donc un événement de n'importe quelle année est conservé. Un événement qui a disparu d'intervals.icu n'est plus dessiné à venir, et Veloq garde son contenu. Un jour passé qui a une activité le dessine encore, marqué **{{label activity.places.status.goneUndated}}**.

Recevoir se passe de la même façon, interrupteur activé ou non, et n'écrit rien sur intervals.icu.

## Ce que devient chaque type

| Sur intervals.icu | Dans Veloq | Modifié ici | Envoyé depuis Veloq |
|---|---|---|---|
| Séance | Séance | Oui | Oui |
| Course A, B ou C | Course, avec sa lettre | Oui, la lettre aussi | Oui |
| Note | Note sur ses jours, ou note de la semaine | Texte et jours | Oui |
| Congé | Absence sur ses jours | Texte et jours | Oui |
| Malade, blessé | Marqué malade ou blessé, verrouillé | Non | Jamais |
| Objectif | À côté du prévu et du fait | Non | Jamais |
| Début de saison, plan | Repère, et le nom du plan sur ses semaines | Non | Jamais |
| Réglages de forme et de seuil | Une ligne sur le jour | Non | Jamais |
| Tout autre type | Son nom et ses jours | Non | Jamais |

Un type marqué « Jamais » est gardé tel que reçu et n'est pas modifié par un envoi. Tout ce que Veloq ne connaît pas est gardé et n'est pas affiché.

## Ce que tu peux modifier sur un événement reçu

Sur un événement reçu, **{{label weekPlan.standInMove}}**, **{{label weekPlan.standInChange}}** et **{{label weekPlan.standInHide}}** ne changent que Veloq. L'original est gardé, et **{{label weekPlan.standInOriginal}}** le remet. Ces choix sont stockés sur le téléphone et font partie de tes sauvegardes.

Avec l'interrupteur activé, une modification d'un événement reçu peut aussi partir vers intervals.icu. Seuls les champs que tu as modifiés sont envoyés, et seulement là où intervals.icu te laisse les changer :

| Événement | Déplacer | Nom | Texte, étapes, durée | Supprimer |
|---|---|---|---|---|
| Créé par Veloq | Oui | Oui | Oui | Oui |
| Le tien, créé sur intervals.icu | Oui | Oui | Oui | Demande d'abord |
| Créé par quelqu'un d'autre, non verrouillé | Oui | Demande d'abord | Demande d'abord | Demande d'abord |
| Verrouillé là-bas | Non | Non | Non | Non |
| Objectifs, saison, plan, réglages, malade ou blessé | Non | Non | Non | Non |

Quand un envoi n'est pas permis, la modification reste dans Veloq et la fiche du jour dit pourquoi, par exemple **{{label planExchange.line.locked}}**.

Supprimer un événement reçu sur intervals.icu demande d'abord confirmation et dit qu'il ne peut pas y être remis. La suppression est envoyée {{fact plan.exchangeUndoSeconds}} secondes après l'appui, donc Annuler reste ouvert jusque-là. Si Annuler est utilisé après l'envoi, l'entrée revient dans Veloq et repart vers intervals.icu comme un nouvel événement.

## Ce qui reste dans Veloq

- Une entrée que tu marques seulement dans Veloq.
- Un objectif, et une absence qui n'a pas encore de fin.
- Une entrée sans jour.
- Une entrée passée qui n'était pas cochée quand tu as activé l'interrupteur.
- Tout ce que tu as modifié dans Veloq pendant que l'interrupteur était désactivé, jusqu'à ce que tu le coches ou l'envoies depuis sa fiche du jour.
- Une modification d'un événement reçu, ou un appariement, qu'intervals.icu n'accepte pas.

## L'activer

L'interrupteur est **{{label planExchange.switch}}**, dans le groupe **{{label planExchange.group}}** de **{{label planReminder.pageTitle}}**, et il n'apparaît qu'avec un compte intervals.icu.

{{walk settings-plan-exchange}}

L'activer ouvre une liste intitulée **{{label planExchange.listTitle}}**. Elle contient chaque entrée qui n'a pas encore d'événement sur intervals.icu, chacune avec une case. Les entrées passées, celles modifiées pendant que l'interrupteur était désactivé et les appariements faits avant aujourd'hui sont repliés sous une ligne chacun, non cochés. Une entrée déjà sur intervals.icu, comme après une restauration, est jointe à son événement et comparée, et elle est comptée sur une seule ligne.

Pour chaque entrée, ce qui est envoyé est le jour, le sport, le texte, la durée, la distance, les étapes et la note. Toute personne qui peut voir ce calendrier sur intervals.icu les voit. Au plus {{fact plan.exchangeDayLimit}} entrées partent vers un même jour. Les suivantes sont refusées, avec la raison sur l'entrée.

### Les deux autorisations

**{{label planExchange.continue}}** ouvre une page d'intervals.icu qui demande deux autorisations ensemble.

| Autorisation | À quoi elle sert | Si elle est refusée |
|---|---|---|
| Écriture du calendrier | Envoyer tes entrées et tes modifications | L'interrupteur reste désactivé, avec une ligne qui dit pourquoi. Rien n'est envoyé |
| Écriture des activités | Envoyer les appariements, c'est-à-dire quelle activité a répondu à quelle entrée | Les entrées partent quand même. Les appariements restent dans Veloq, et **{{label planExchange.allow}}** redemande |

La connexion ne demande que l'accès en lecture. Une clé d'API personnelle détient déjà les deux autorisations et n'affiche aucune page. Une connexion ne demande jamais moins que ce que le téléphone détient déjà.

## Appariements

Un appariement est ta propre déclaration qu'une activité a répondu à une entrée. Il n'est envoyé que si l'entrée est sur intervals.icu et que l'activité y est aussi. Un appariement fait avant l'interrupteur, ou restauré, n'est envoyé que si tu l'as coché dans la liste. Un appariement qu'intervals.icu a déjà réglé autrement n'est jamais remplacé. Un appariement que tu retires dans Veloq n'est pas retiré sur intervals.icu, et reste retiré dans Veloq.

## Quand les deux côtés changent

- Les champs différents sont fusionnés. Une modification sur intervals.icu d'un champ que tu n'as pas touché est récupérée, et tes champs modifiés sont envoyés.
- Une entrée passée, appariée ou verrouillée n'est jamais modifiée par une passe. Sa fiche du jour dit qu'elle a changé sur intervals.icu et propose **{{label planExchange.useTheirs}}**.
- Quand les deux côtés ont changé le même champ, Veloq envoie le tien et garde le leur en attente. La fiche du jour montre les deux, et **{{label planExchange.useTheirs}}** ou **{{label planExchange.keepMine}}** répond.
- Un texte qui ne peut pas être redécoupé en note et en étapes octet pour octet n'est jamais reconstruit. Il est gardé en entier.
- Quand intervals.icu calcule lui-même un champ, comme une durée à partir d'étapes chronométrées, Veloq n'envoie pas le champ et ne le récupère pas.

## Quand un événement a disparu d'intervals.icu

Une entrée dont l'événement a été supprimé là-bas garde sa place dans Veloq et affiche **{{label planExchange.line.removedThere}}**. Elle n'est pas renvoyée, sauf si tu choisis **{{label planExchange.sendAgain}}**. Plus de {{fact plan.exchangeBrake}} événements trouvés disparus en une passe arrêtent la passe pour eux. Rien n'est appliqué, et un élément du panneau de notifications demande. Une suppression que tu as faite toi-même est comptée à part et n'est jamais arrêtée.

## Le désactiver

Désactiver l'interrupteur arrête tout envoi. Veloq demande quoi faire de ce qu'il a envoyé :

- **Les laisser là-bas.** Les événements restent sur intervals.icu. Chaque lien reste en attente, donc réactiver l'interrupteur les joint et les compare, et ne renvoie rien deux fois.
- **Retirer ceux que Veloq a ajoutés.** Veloq supprime ces événements par identifiant, et rien d'autre, puis se désactive. Les événements créés ailleurs ne sont jamais touchés. La ligne d'état décompte ce qui reste à retirer. Chaque entrée reste dans Veloq dans les deux cas.

## Après une restauration

L'interrupteur est désactivé après une restauration, sur une nouvelle bibliothèque et sous un autre compte. Il nomme le compte vers lequel il envoie, et une sauvegarde n'est pas un compte. Les liens reviennent non confirmés et sans demande, donc la première passe après une restauration n'envoie rien et ne change aucun événement. Réactive l'interrupteur pour choisir ce qui part.

## Ce qui se perd

| Entrée | Sur intervals.icu |
|---|---|
| Étapes avec un objectif de fréquence cardiaque en battements par minute | Un pourcentage de la fréquence cardiaque au seuil quand elle est stockée, sinon l'étape part sans objectif |
| Un objectif dans des unités qu'intervals.icu ne lit pas | L'étape part sans lui |
| Une étape qui attend un appui | Du texte |
| Une séance de musculation | Ses séries en texte. Elles restent des séries dans Veloq |
| Le temps visé d'une course | Une ligne dans la description |
| Une durée saisie à côté d'étapes chronométrées, ou une distance à côté d'étapes chronométrées | Non envoyée. intervals.icu la calcule à partir des étapes |
| Une ligne de note qui se lit comme une étape | Envoyée avec une puce, donc elle reste du texte |

Rien n'est perdu dans Veloq. L'entrée garde chaque champ, et sa fiche du jour nomme ce qui n'a pas traversé.

## La seule chose envoyée avec l'interrupteur désactivé

Un enregistrement démarré depuis une séance reçue envoie le numéro de cette séance avec son envoi, pour qu'intervals.icu puisse apparier les deux. C'est la seule écriture, elle ne demande aucune nouvelle autorisation, et c'était pareil dans la 0.4.1.

La [politique de confidentialité](/privacy/) dit la même chose de ce qui quitte le téléphone. Pour les entrées elles-mêmes, voir [l'écran du plan](../../fitness/the-plan-screen/).
