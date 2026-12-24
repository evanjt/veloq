---
title: Connect
description: Un navigateur ou un terminal sur ton ordinateur qui lit et modifie la bibliothèque de ton téléphone, et le détail qui se trouve dessous.
sidebar:
  order: 6
translatedFrom: 5960fb1c886d1298699b9102b0cdf7eea537ff0f
claims:
  - says: Connect is not behind an experimental switch, and its row in Settings is always shown.
    proof: src/features/settings/screens/SettingsTabScreen.tsx
  - says: There is no account, no cloud copy and no login on the Connect page; the phone answers over one encrypted channel.
    proof: web/connect/index.html
---

Connect permet à un ordinateur de regarder ta bibliothèque et de la modifier, pendant qu'elle reste sur ton téléphone. Il n'y a ni compte ni copie sur un serveur Veloq : la page, la commande `veloq` et le paquet Python interrogent chacun ton téléphone, par un seul canal chiffré entre les deux appareils.

La page se trouve à veloq.fit/connect, et tu la lies en scannant un code avec ton téléphone.

## Commencer ici

- [Lier un ordinateur](linking-a-computer/) : scanner un code, choisir ce que l'ordinateur peut faire, et retirer la liaison.
- [Une visite de Connect](a-tour-of-connect/) : les pages, ce qu'un grand écran ajoute, et ce qui reste sur le téléphone.
- [Importer et exporter sur un ordinateur](import-and-export-on-a-computer/) : déposer un dossier d'activités, ou sortir la bibliothèque.
- [Quand la liaison ne se fait pas](when-the-link-does-not-form/) : ce que signifie chaque message.

## Le détail

Ce que calculent les pages d'analyse, comment le laboratoire de détection essaie des réglages, ce qui traverse la liaison, comment faire tourner ton propre relais, et les clés.


- [Les pages d'analyse](advanced/the-analysis-pages/)
- [Le laboratoire de détection](advanced/the-detection-lab/)
- [Ce que la liaison envoie](advanced/what-the-link-sends/)
- [Faire tourner ton propre relais](advanced/running-your-own-relay/)
- [Raccourcis clavier](advanced/keyboard-shortcuts/)
