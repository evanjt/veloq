---
title: La démo
description: Une bibliothèque d'exemple pour regarder autour de toi avant de te connecter à quoi que ce soit, et comment en sortir.
sidebar:
  order: 3
translatedFrom: 14ad99d269392653f74c420578ae50c2167b2ff9
claims:
  - says: The demo is seeded from sample activities bundled in the app, with no credential and no network to a provider.
    proof: src/shared/app/seedDemoEngine.ts
  - says: Nothing from the demo is kept, and leaving it returns you to the sign-in screen.
    proof: src/features/settings/components/DemoLeaveSection.tsx
  - says: The demo never uploads.
    proof: src/shared/app/source/writeBack.ts
  - says: The demo sends no notifications.
    proof: src/shared/app/source/sessionNotify.ts
  - says: Starting the demo over a library that holds real activities asks first, because it deletes that library.
    proof: src/features/auth/lib/accountChange.ts
---

Tu n'es pas prêt à donner un identifiant, ni à rassembler un tas de fichiers ? **{{label login.tryDemo}}** ouvre une bibliothèque d'activités d'exemple, avec les cartes, les graphiques, les chiffres de forme et un calendrier planifié, pour que les écrans aient de quoi se montrer.

Ses activités sont des données d'exemple intégrées à l'appli, sans lien avec aucun compte. Elles sont datées par rapport à aujourd'hui, si bien que le fil paraît récent à chaque ouverture.

## Ce qu'est la démo, et ce qu'elle n'est pas

C'est une façon de voir l'appli. Elle n'utilise aucun compte et ne parle à aucun fournisseur. Elle n'envoie rien et n'émet aucune notification. Rien n'en est conservé : fermer l'appli y met fin.

Ce n'est pas un bac à sable pour tes propres données. Si tu as déjà sur le téléphone une bibliothèque avec de vraies activités, lancer la démo demande d'abord confirmation, puisqu'elle remplace cette bibliothèque. Réponds non, et rien ne change.

Pendant qu'elle tourne, une bannière **{{label demo.banner}}** l'indique, avec un bouton **{{label settings.leaveDemo}}** pour le moment où tu es prêt.

## En sortir

Ouvre **{{label settings.account}}**, la première ligne de l'onglet Réglages. La dernière carte de cette page est **{{label settings.leaveDemo}}**. Elle demande une fois, puis te ramène à l'écran de connexion.

{{walk settings-account-leave-demo}}

À partir de là, [n'importe quelle façon d'entrer](../ways-in/) convient. Te connecter par-dessus la démo efface discrètement les activités d'exemple.
