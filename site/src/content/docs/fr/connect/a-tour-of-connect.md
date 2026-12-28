---
title: Une visite de Connect
description: Le cadre de la page Connect, les pages qu'elle contient, ce qu'elle sait faire et que le téléphone ne sait pas, et ce qui reste sur le téléphone.
sidebar:
  order: 3
translatedFrom: e7b334b6e7a66e6e94c3c5b063193a0b09a239fe
claims:
  - says: The sidebar groups the pages as Training, Analysis and Strength, with Library and Settings at the foot.
    proof: web/connect/pages.ts
  - says: Every page, filter and selection has its own address, so Back, bookmarks and copied links work.
    proof: web/connect/router.ts
  - says: Saved views are kept on the phone, so every linked browser sees them.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/saved_views.rs
  - says: The page keeps a copy that anyone who can use that browser can read, and draws pages it already holds without the phone, dated as of the last sync.
    proof: web/connect/copy.ts
  - says: Every edit offers undo in a toast.
    proof: web/connect/ui/Toast.tsx
  - says: Maps, Summary card, Notifications and Backup show on the computer and do not change there.
    proof: web/connect/settings.ts
  - says: Each chart can be viewed as a table, saved as a CSV or saved as an image.
    proof: web/connect/charts/ChartToolbar.tsx
---

Connect, c'est Veloq sur grand écran, qui lit la bibliothèque de ton téléphone. Cette page en est le plan. [Lier un ordinateur](../linking-a-computer/) vient d'abord si tu ne l'as pas encore fait.

{{walk connect-frame}}

## Le cadre

À gauche se trouve la barre latérale, en groupes. **Entraînement** contient Activités, Calendrier, Carte, Routes et Sections. **Analyse** contient Forme, Volume, Courbes, Zones, Périodes, Explorer et Aperçus. **Renforcement** contient Renforcement, Exercices et Séances. Bibliothèque et Réglages sont tout en bas, et une session en direct n'apparaît dans la barre du haut que pendant que le téléphone en enregistre une.

En haut, tu trouves la recherche, la pastille de connexion et un menu du compte avec la langue, le thème, la taille du texte, l'interrupteur de la copie et un autre pour désactiver les raccourcis à une seule touche. Appuie sur `Ctrl K` (`⌘ K` sur un Mac) pour la palette de commandes, et sur `?` pour les touches. Chaque page a aussi une touche courte, listée dans les [raccourcis clavier](../advanced/keyboard-shortcuts/).

Chaque page, chaque filtre et chaque sélection est dans l'adresse : Retour fonctionne donc, un marque-page te ramène au même tableau filtré, et un lien copié ouvre la même vue dans un autre navigateur lié.

## Ce qu'un grand écran ajoute

- **Activités** est un seul tableau de tout, avec des filtres par sport, distance, durée et plus, des colonnes que tu choisis et redimensionnes, des totaux, et un regroupement par étiquette. Sélectionne des lignes pour les comparer, les étiqueter, les masquer de la carte de chaleur ou les exporter.
- **Comparer** place deux activités, sections ou exercices ou plus sur un même jeu d'axes.
- **Forme, Volume, Courbes, Zones et Périodes** prennent une plage de dates et la dessinent plus grande qu'un téléphone ne le peut. Périodes met deux plages côte à côte.
- **Explorer** trace n'importe quelle mesure contre n'importe quelle autre et ajuste une droite. [Les pages d'analyse](../advanced/the-analysis-pages/) expliquent comment.
- **Sections** et **Routes** ont les listes et l'édition. La page d'une section garde son historique sous l'onglet {{label connectPage.sections.history}}, et celle d'un itinéraire se termine par le sien, une page à la fois. Une section disparue montre toujours son historique, et le lien de changement d'une activité l'ouvre à cette entrée. Le [laboratoire de détection](../advanced/the-detection-lab/) essaie des réglages de sections sur une carte avant que tu les gardes.
- **Séances** construit une séance de renforcement enregistrée avec un clavier.

Les vues que tu enregistres sont gardées sur le téléphone, donc tous les navigateurs liés les voient.

## Graphiques et tableaux en fichiers

Chaque graphique a un menu pour l'afficher en tableau, enregistrer le CSV ou enregistrer une image. Un tableau enregistre les colonnes que tu vois.

## Modifier des choses

Les modifications faites ici sont faites sur le téléphone. Quand un changement peut être annulé, sa notification propose d'annuler, et `Ctrl Z` annule le dernier. Un changement a besoin du téléphone : si Veloq n'est pas ouvert et devant toi, la page le dit et attend. La lecture fonctionne sans.

## Tâches d'arrière-plan

Library liste chaque tâche que le téléphone exécute, sous son groupe. Chaque ligne montre l'état de la tâche, ce qu'elle attend et sa dernière exécution. Un ordinateur lié avec le droit de modification reçoit aussi les boutons que le téléphone offre pour cette tâche, comme Pause et Run now. Annuler une sauvegarde ou une exécution de sections demande d'abord confirmation, comme sur le téléphone. Un ordinateur lié en lecture seule voit la liste et aucun bouton.

## Ce qui reste sur le téléphone

Certains réglages se lisent ici et se changent sur le téléphone : les cartes, la carte de résumé et les notifications, et la page de sauvegarde ne fait que rapporter. Les capteurs, l'enregistrement, ton compte, la sauvegarde et la restauration, et le vidage du cache sont réservés au téléphone. Il n'existe aucun moyen de supprimer une seule activité, ni ici ni sur le téléphone en dehors d'un panneau de débogage. Les options qui existent sont de la masquer de la carte de chaleur, de l'exclure d'une route et de supprimer toute la bibliothèque.

## Travailler sans le téléphone

Quand la copie est activée, les pages déjà conservées s'ouvrent sans le téléphone et affichent **Au** avec l'heure. Une page non conservée dit qu'elle a besoin de ton téléphone. [Lier un ordinateur](../linking-a-computer/) explique comment désactiver la copie.
