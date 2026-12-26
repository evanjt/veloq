---
title: Fonctions expérimentales
description: Les six fonctions inachevées derrière un interrupteur, ce que chacune ajoute, et à quoi t'engage l'activation de l'une d'elles.
sidebar:
  order: 5
translatedFrom: 01bbb700dc768af28b0806d43d7130813b44f52c
claims:
  - says: There are six experimental features, each off until turned on, and no switch turns them all on.
    proof: src/features/settings/lib/experimentalFeatures.ts#EXPERIMENTAL_FEATURES
  - says: A surface that belongs to a feature shows only while that feature is explicitly on.
    proof: src/features/settings/lib/experimental.ts#isExperimentalOn
  - says: The experimental page sits in the Developer group of Settings.
    proof: src/features/settings/components/DeveloperSection.tsx#DeveloperSection
  - says: Section correlations is a card on section pages, and its list chip needs a source that serves wellness.
    proof: src/features/routes/hooks/useWellnessLinksShown.ts#useWellnessLinksShown
  - says: Check Garmin in the background is a switch of its own, and the background check reads it.
    proof: modules/veloqrs/rust/veloqrs/src/push/garmin_check.rs#EXPERIMENTAL_FEATURE
  - says: The same switch lets Veloq send a Garmin watch the sections it is owed while Veloq is closed, and only to a watch that has taken sections before.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/watch_sections.rs#owed_watches
  - says: Climbing bests is a section of the best efforts screen.
    proof: src/features/fitness/screens/BestEffortsScreen.tsx#ClimbingSection
  - says: Update activities from Garmin gates the swap, the stub update, the automatic swap and the upload of originals that change intervals.icu's copy.
    proof: src/features/settings/lib/experimental.ts#garminAccountShown
  - says: Read a watch over USB reads activities from a Garmin watch on a cable, on Android only, and never writes to the watch.
    proof: src/features/settings/components/WatchImportPage.tsx
  - says: Grade adjusted draws both directions of a running section or route on one plot.
    proof: src/features/routes/components/section/PerformanceChartPanel.tsx
---

Six fonctions de Veloq sont des aperçus. Elles sont désactivées, cachées tant qu'elles le sont, et chacune s'active avec son propre interrupteur. Cette page est le seul endroit où elles sont décrites. Les autres pages les laissent de côté et renvoient ici.

Ouvre **{{label experimental.title}}** dans le groupe **{{label about.developer}}**, tout en bas des Réglages. La ligne indique combien sont activées.

La page s'ouvre sur une note : {{label experimental.previewNote}} Un interrupteur ne vaut que pour sa fonction, et il n'y a pas d'interrupteur général.

## Ce qui se cache derrière un interrupteur

### {{label experimental.sectionCorrelations.title}}

{{label experimental.sectionCorrelations.blurb}} En l'activant, tu ajoutes aux pages de sections une carte qui met des mesures de bien-être, comme le sommeil ou la fréquence cardiaque au repos, à côté de ta vitesse sur la section, ainsi qu'une pastille dans la liste des sections. La pastille demande une source qui fournit le bien-être.

### {{label experimental.garminUpdate.title}}

{{label experimental.garminUpdate.blurb}} Quatre actions modifient **ton compte intervals.icu** et se trouvent donc derrière cet interrupteur : remplacer une copie par le fichier de Garmin, mettre à jour une activité réduite à un squelette, le remplacement automatique, et l'envoi des fichiers d'origine. La connexion Garmin elle-même, avec son identification et sa récupération, n'est pas derrière. Seule une bibliothèque de démo garde ses écrans Garmin derrière l'interrupteur, puisqu'une démo n'a aucun Garmin à connecter. Avec l'interrupteur activé, le remplacement automatique apparaît comme **{{label backgroundJobs.jobTitle.garminSwap}}** dans les tâches d'arrière-plan, avec Pause, Resume et Run now.

### {{label experimental.garminBackgroundCheck.title}}

{{label experimental.garminBackgroundCheck.blurb}} Elle est désactivée tant que tu ne l'actives pas, et sans clé Garmin la vérification le dit et ne demande rien à Garmin.

Le même interrupteur garde à jour les sections de ta montre pendant que Veloq est fermé. Bats un record lors d'une sortie du mardi, n'ouvre jamais Veloq, et une fois la sortie enregistrée, le téléphone envoie à l'écran Veloq de ta Garmin le nouveau record à battre. Il n'atteint qu'une montre qui a déjà pris des sections depuis l'écran Veloq, il n'affiche aucune notification, et si la montre est hors de portée il réessaie plus tard.

### {{label experimental.climbingBests.title}}

{{label experimental.climbingBests.blurb}} Elle ajoute une partie dédiée à la montée sur l'écran des meilleurs efforts, pour les sports qui grimpent.

### {{label experimental.gradeAdjusted.title}} ({{label experimental.beta}})

{{label experimental.gradeAdjusted.blurb}} Les graphiques d'une section ou d'un parcours de course à pied gagnent une vue qui met les deux sens sur un seul tracé, en allure équivalente à plat.

### {{label experimental.usbWatch.title}}

{{label experimental.usbWatch.blurb}} Branche une montre Garmin et l'écran de la montre liste les activités qui manquent à ta bibliothèque, prêtes à être lues. Elle a sa propre page : [Une montre Garmin sur un câble](../../../sources/garmin-watch-cable/).

## À quoi t'engage l'activation

La note de la page dit qu'en en activant une, tu acceptes que ses données puissent être effacées lors d'une prochaine mise à jour, car ce sont des aperçus. Chaque ligne a un lien, {{label experimental.open}}, vers l'endroit où la fonction se montre. Pour les corrélations de section et l'allure ajustée à la pente, c'est un exemple de section tiré de ta bibliothèque, et la ligne le dit quand rien dans ta bibliothèque ne montre encore la fonction. Pour les autres, c'est l'écran Garmin, que les deux fonctions Garmin ouvrent, et l'écran des meilleurs efforts. La fonction de la montre n'a pas de lien, car son écran ne s'affiche qu'avec une montre sur le câble.

## Mode débogage

Le mode débogage n'est pas une fonction expérimentale. Il ajoute un tableau de bord pour développeurs et des diagnostics sur les pages d'activité, de section et de parcours, et se débloque en touchant la ligne de version tout en bas des Réglages. [La référence des Réglages](../settings-reference/) explique comment.
