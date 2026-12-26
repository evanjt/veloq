---
title: Personnaliser les écrans
description: Quels blocs chaque écran montre, dans quel ordre, et comment le changer.
sidebar:
  order: 8
translatedFrom: f471fc9df6c14534e9c8b25cebe0ed82408382d9
claims:
  - says: Edit screens turns blocks on or off and moves them up or down, and Done saves, Cancel leaves and Reset to default restores.
    proof: src/features/settings/screens/EditLayoutSheet.tsx
  - says: The screens that can be edited are section, route, fitness, activity, the feed card and insights.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/screen_layout.rs
  - says: On the activity screen the charts are always shown, and zones and stat cards can be switched on or off but their order does not change.
    proof: src/features/activity/components/ActivityChartsSection.tsx
  - says: On the feed card the duration is always shown.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/screen_layout.rs
---

Tout le monde ne veut pas le même écran. Un nageur n'a que faire d'une piste de puissance, et un coureur n'a pas besoin de la cadence sur chaque carte du fil. La plupart des écrans te laissent choisir ce qu'ils montrent.

## Modifier les écrans

Ouvre Réglages, puis **{{label layout.editScreens}}**. Choisis un écran, puis active ou désactive ses blocs et déplace-les vers le haut ou le bas. **{{label common.done}}** enregistre, **{{label common.cancel}}** laisse tout comme avant, et **{{label layout.reset}}** remet les choses à zéro.

{{walk settings-edit-screens}}

{{walk tab-settings}}

Tu peux aussi y accéder depuis l'écran lui-même : le menu qui s'ouvre en gardant le doigt sur une carte du fil, une note en bas des graphiques indiquant combien de blocs sont masqués, et les écrans de section, d'itinéraire, de forme et d'activité ont chacun une entrée, celle de l'activité dans le menu de son en-tête.

Ce qui peut être modifié :

- Pages de **section** et d'**itinéraire** : leurs blocs. Le bloc de performance d'une section s'affiche toujours.
- **Fitness** : ses blocs.
- **Activité** : les graphiques s'affichent toujours. Les zones et les cartes de statistiques peuvent être activées ou désactivées, mais leur ordre ne change pas. Treize pistes de graphique sont désactivées tant que tu ne les choisis pas, et leur ordre change bel et bien.
- **Carte du fil** : distance, durée et dénivelé. La durée s'affiche toujours.
- **Insights** : quelles catégories apparaissent. On peut les masquer, pas les réordonner.

Une catégorie qui porte un sport (records, tendances, itinéraires, tendances d'efficacité, records périmés et changements de section) ouvre une page avec une rubrique Sports. Elle a un interrupteur pour chaque famille de sports de ta bibliothèque, tous activés au départ. Désactiver une famille retire ses lignes de cette catégorie, et du widget Insights. Une bibliothèque avec une seule famille n'affiche aucun interrupteur.

## La carte récapitulative

La carte en haut du fil a sa propre page, **{{label settings.summaryCard}}** : l'afficher ou non, afficher ou non son mini-graphique, et quels chiffres elle porte. Voir [le fil](../the-feed/).
