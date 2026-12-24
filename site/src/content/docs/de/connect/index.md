---
title: Connect
description: Ein Browser oder ein Terminal auf deinem Computer, die die Bibliothek auf deinem Telefon lesen und bearbeiten, und die Details dazu.
sidebar:
  order: 6
translatedFrom: 5960fb1c886d1298699b9102b0cdf7eea537ff0f
claims:
  - says: Connect is not behind an experimental switch, and its row in Settings is always shown.
    proof: src/features/settings/screens/SettingsTabScreen.tsx
  - says: There is no account, no cloud copy and no login on the Connect page; the phone answers over one encrypted channel.
    proof: web/connect/index.html
---

Mit Connect kann ein Computer deine Bibliothek ansehen und ändern, während die Bibliothek auf deinem Telefon bleibt. Es gibt kein Konto und keine Kopie auf einem Veloq-Server: Die Seite, der Befehl `veloq` und das Python-Paket fragen jeweils dein Telefon, über einen verschlüsselten Kanal zwischen den beiden Geräten.

Die Seite liegt unter veloq.fit/connect, und du verknüpfst sie, indem du mit dem Telefon einen Code scannst.

## Hier geht's los

- [Einen Computer verknüpfen](linking-a-computer/): einen Code scannen, wählen, was der Computer darf, und die Verknüpfung wieder lösen.
- [Ein Rundgang durch Connect](a-tour-of-connect/): die Seiten, was ein breiter Bildschirm dazugibt und was auf dem Telefon bleibt.
- [Import und Export am Computer](import-and-export-on-a-computer/): einen Ordner mit Aktivitäten hineinziehen oder die Bibliothek herausnehmen.
- [Wenn die Verknüpfung nicht zustande kommt](when-the-link-does-not-form/): was die einzelnen Meldungen bedeuten.

## Die Details

Was die Analyseseiten berechnen, wie das Erkennungslabor Einstellungen ausprobiert, was über die Verknüpfung gesendet wird, wie du dein eigenes Relay betreibst und die Tastenkürzel.


- [Die Analyseseiten](advanced/the-analysis-pages/)
- [Das Erkennungslabor](advanced/the-detection-lab/)
- [Was die Verknüpfung sendet](advanced/what-the-link-sends/)
- [Dein eigenes Relay betreiben](advanced/running-your-own-relay/)
- [Tastenkürzel](advanced/keyboard-shortcuts/)
