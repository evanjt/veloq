---
title: Fonctions expérimentales
description: Les cinq fonctions inachevées derrière un interrupteur, ce que chacune ajoute, et à quoi t'engage l'activation de l'une d'elles.
sidebar:
  order: 5
translatedFrom: ff829c332791b32b7b5a8785b8e7cb4ce6697ac2
claims:
  - says: There are five experimental features, each off until turned on, and no switch turns them all on.
    proof: src/features/settings/lib/experimentalFeatures.ts#EXPERIMENTAL_FEATURES
  - says: A surface that belongs to a feature shows only while that feature is explicitly on.
    proof: src/features/settings/lib/experimental.ts#isExperimentalOn
  - says: The experimental page sits in the Developer group of Settings.
    proof: src/features/settings/components/DeveloperSection.tsx#DeveloperSection
  - says: Section correlations is a card on section pages, and its list chip needs a source that serves wellness.
    proof: src/features/routes/hooks/useWellnessLinksShown.ts#useWellnessLinksShown
  - says: Check Garmin in the background is a switch of its own, and the background check reads it.
    proof: modules/veloqrs/rust/veloqrs/src/push/garmin_check.rs#EXPERIMENTAL_FEATURE
  - says: Climbing bests is a section of the best efforts screen.
    proof: src/features/fitness/screens/BestEffortsScreen.tsx#ClimbingSection
  - says: Update activities from Garmin gates the swap, the stub update, the automatic swap and the upload of originals that change intervals.icu's copy.
    proof: src/features/settings/lib/experimental.ts#garminAccountShown
  - says: Grade adjusted draws both directions of a running section or route on one plot.
    proof: src/features/routes/components/section/PerformanceChartPanel.tsx
---

Cinq fonctions de Veloq sont des aperçus. Elles sont désactivées, cachées tant qu'elles le sont, et chacune s'active avec son propre interrupteur. Cette page est le seul endroit où elles sont décrites. Les autres pages les laissent de côté et renvoient ici.

Ouvre **{{label experimental.title}}** dans le groupe **{{label about.developer}}**, tout en bas des Réglages. La ligne indique combien sont activées.

La page s'ouvre sur une note : {{label experimental.previewNote}} Un interrupteur ne vaut que pour sa fonction, et il n'y a pas d'interrupteur général.

## Ce qui se cache derrière un interrupteur

### {{label experimental.sectionCorrelations.title}}

{{label experimental.sectionCorrelations.blurb}} En l'activant, tu ajoutes aux pages de sections une carte qui met des mesures de bien-être, comme le sommeil ou la fréquence cardiaque au repos, à côté de ta vitesse sur la section, ainsi qu'une pastille dans la liste des sections. La pastille demande une source qui fournit le bien-être.

### {{label experimental.garminUpdate.title}}

{{label experimental.garminUpdate.blurb}} Quatre actions modifient **ton compte intervals.icu** et se trouvent donc derrière cet interrupteur : remplacer une copie par le fichier de Garmin, mettre à jour une activité réduite à un squelette, le remplacement automatique, et l'envoi des fichiers d'origine. La connexion Garmin elle-même, avec son identification et sa récupération, n'est pas derrière. Seule une bibliothèque de démo garde ses écrans Garmin derrière l'interrupteur, puisqu'une démo n'a aucun Garmin à connecter.

### {{label experimental.garminBackgroundCheck.title}}

{{label experimental.garminBackgroundCheck.blurb}} Elle est désactivée tant que tu ne l'actives pas, et sans clé Garmin la vérification le dit et ne demande rien à Garmin.

### {{label experimental.climbingBests.title}}

{{label experimental.climbingBests.blurb}} Elle ajoute une partie dédiée à la montée sur l'écran des meilleurs efforts, pour les sports qui grimpent.

### {{label experimental.gradeAdjusted.title}} ({{label experimental.beta}})

{{label experimental.gradeAdjusted.blurb}} Les graphiques d'une section ou d'un parcours de course à pied gagnent une vue qui met les deux sens sur un seul tracé, en allure équivalente à plat.

## À quoi t'engage l'activation

La note de la page dit qu'en en activant une, tu acceptes que ses données puissent être effacées lors d'une prochaine mise à jour, car ce sont des aperçus. Chaque ligne a un lien, {{label experimental.open}}, vers l'endroit où la fonction se montre. Pour les corrélations de section et l'allure ajustée à la pente, c'est un exemple de section tiré de ta bibliothèque, et la ligne le dit quand rien dans ta bibliothèque ne montre encore la fonction. Pour les autres, c'est l'écran Garmin, que les deux fonctions Garmin ouvrent, et l'écran des meilleurs efforts.

## Mode débogage

Le mode débogage n'est pas une fonction expérimentale. Il ajoute un tableau de bord pour développeurs et des diagnostics sur les pages d'activité, de section et de parcours, et se débloque en touchant la ligne de version tout en bas des Réglages. [La référence des Réglages](../settings-reference/) explique comment.
