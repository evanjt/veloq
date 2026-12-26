---
title: Garmin
description: Lire tes activités et ton bien-être Garmin avec une clé créée dans Garmin Connect, seule ou à côté d'intervals.icu.
sidebar:
  order: 3
translatedFrom: b600ade856a10351ab897ad75d8cbe878492e706
claims:
  - says: The Garmin source brings every activity back to your first, and your wellness, and needs a key you make in Garmin Connect.
    proof: src/features/settings/components/AddSourceSheet.tsx#DETAIL_KEY
  - says: The key is kept on the phone and sent only to Garmin, never to Veloq's server.
    proof: src/features/settings/components/GarminConnector.tsx
  - says: A Garmin key needs no intervals.icu account.
    proof: src/shared/app/source/index.ts#SOURCES
  - says: Garmin is checked for new activities when the app opens, and by a pull in the background.
    proof: src/features/settings/components/SourcesList.tsx#UPDATES_KEY
  - says: A Garmin key added beside an intervals.icu sign-in never replaces it.
    proof: src/features/auth/components/GarminSetupHost.tsx
  - says: Activities intervals.icu does not have are kept in the library and shown in the lists, and do not change the fitness figures.
    proof: src/i18n/locales/en-GB.json#feedHintIntervals
  - says: When intervals.icu and Garmin hold activities on the same days but almost none match, the Sources list warns that each activity can show twice.
    proof: src/i18n/locales/en-GB.json#overlapTitle
  - says: Removing Garmin deletes the key from the phone, and the key keeps working at Garmin until you delete it there.
    proof: src/features/settings/lib/sourceRemoval.ts#withRemovalEffects
  - says: An activity deleted on Garmin stays in the library.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/library/sources.rs
---

Certaines activités Garmin n'arrivent jamais dans intervals.icu, et certaines arrivent sans leurs données. Une clé Garmin permet à Veloq de les lire directement chez Garmin. Elle ramène chaque activité jusqu'à ta première, et ton bien-être.

## Créer la clé

Tu crées la clé dans Garmin Connect. La feuille Garmin de Veloq renvoie vers la page, prend la clé que tu colles, et dit tout de suite si Garmin l'a acceptée, si elle a été copiée en entier, et si elle peut lire tes activités. La clé reste sur le téléphone et ne va que chez Garmin. Utilise-la dans le cadre des conditions de Garmin.

## Seule, ou à côté d'intervals.icu

Elle n'a pas besoin de compte intervals.icu. Si tu te connectes aussi avec intervals.icu, la clé s'ajoute à côté et ne le remplace jamais, donc les alertes et le calendrier d'intervals.icu restent actifs. Les activités qu'intervals.icu n'a pas restent dans ta bibliothèque et apparaissent dans tes listes, mais ne changent pas les chiffres de condition physique. Si les deux détiennent des activités sur les mêmes jours mais que presque aucune ne correspond, la liste Sources avertit que chaque activité peut apparaître en double.

## Quand elle se met à jour

Garmin n'envoie aucune notification push. Veloq va chercher à l'ouverture de l'app et à l'actualisation, et en arrière-plan, donc une activité de ce matin est là quand tu ouvres l'app, mais pas à la seconde où elle se termine. Une première récupération remonte un mois à la fois et peut prendre un moment. Tu peux la mettre en pause depuis sa page sous Tâches en arrière-plan, et Reprendre continue à partir du mois atteint. Une pause tient jusqu'à ce que tu la lèves, et l'actualisation ne la lève pas. Annuler l'exécution termine le passage en cours sans pause. Si Garmin refuse la clé, la page propose Ouvrir la page Garmin, où tu la remplaces. Le détail est dans [comment fonctionne la synchronisation](../advanced/how-sync-works/).

## La retirer

Retirer Garmin supprime la clé du téléphone et garde toutes les activités qu'elle a apportées. Il te faudra une nouvelle clé pour te reconnecter, et l'ancienne continue de fonctionner chez Garmin jusqu'à ce que tu la supprimes là-bas. Une activité que tu supprimes sur Garmin n'est pas retirée de Veloq. Voir [retirer une source](../removing-a-source/).
