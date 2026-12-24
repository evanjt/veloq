---
title: Connect
description: Een browser of een terminal op je computer die de bibliotheek op je telefoon leest en bewerkt, en het detail eronder.
sidebar:
  order: 6
translatedFrom: 5960fb1c886d1298699b9102b0cdf7eea537ff0f
claims:
  - says: Connect is not behind an experimental switch, and its row in Settings is always shown.
    proof: src/features/settings/screens/SettingsTabScreen.tsx
  - says: There is no account, no cloud copy and no login on the Connect page; the phone answers over one encrypted channel.
    proof: web/connect/index.html
---

Met Connect kan een computer je bibliotheek bekijken en wijzigen, terwijl de bibliotheek op je telefoon blijft. Er is geen account en geen kopie op een Veloq-server: de pagina, het commando `veloq` en het Python-pakket vragen het elk aan je telefoon, over één versleuteld kanaal tussen de twee apparaten.

De pagina staat op veloq.fit/connect, en je koppelt hem door met je telefoon een code te scannen.

## Hier beginnen

- [Een computer koppelen](linking-a-computer/): scan een code, kies wat de computer mag doen en haal de koppeling weer weg.
- [Een rondleiding door Connect](a-tour-of-connect/): de pagina's, wat een breed scherm toevoegt en wat op de telefoon blijft.
- [Importeren en exporteren op een computer](import-and-export-on-a-computer/): zet een map met activiteiten erin, of haal de bibliotheek eruit.
- [Als de koppeling niet tot stand komt](when-the-link-does-not-form/): wat elk bericht betekent.

## De details

Wat de analysepagina's uitrekenen, hoe het detectielab instellingen probeert, wat over de koppeling gaat, hoe je je eigen relay draait en de sleutels.


- [De analysepagina's](advanced/the-analysis-pages/)
- [Het detectielab](advanced/the-detection-lab/)
- [Wat de koppeling verstuurt](advanced/what-the-link-sends/)
- [Je eigen relay draaien](advanced/running-your-own-relay/)
- [Sneltoetsen](advanced/keyboard-shortcuts/)
