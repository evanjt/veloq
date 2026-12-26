---
title: Connect
description: En browser eller en terminal på din computer, der læser og redigerer biblioteket på din telefon, og detaljerne under den.
sidebar:
  order: 6
translatedFrom: 5960fb1c886d1298699b9102b0cdf7eea537ff0f
claims:
  - says: Connect is not behind an experimental switch, and its row in Settings is always shown.
    proof: src/features/settings/screens/SettingsTabScreen.tsx
  - says: There is no account, no cloud copy and no login on the Connect page; the phone answers over one encrypted channel.
    proof: web/connect/index.html
---

Connect lader en computer se på dit bibliotek og ændre det, mens biblioteket bliver på din telefon. Der er ingen konto og ingen kopi på en Veloq-server: siden, kommandoen `veloq` og Python-pakken spørger hver især din telefon over én krypteret kanal mellem de to enheder.

Siden ligger på veloq.fit/connect, og du forbinder den ved at scanne en kode med din telefon.

## Start her

- [Forbind en computer](linking-a-computer/): scan en kode, vælg hvad computeren må, og fjern linket igen.
- [En rundtur i Connect](a-tour-of-connect/): siderne, hvad en bred skærm tilføjer, og hvad der bliver på telefonen.
- [Import og eksport på en computer](import-and-export-on-a-computer/): slip en mappe med aktiviteter ind, eller tag biblioteket ud.
- [Når linket ikke dannes](when-the-link-does-not-form/): hvad hver besked betyder.

## Detaljerne

Hvad analysesiderne regner ud, hvordan detektionslaboratoriet afprøver indstillinger, hvad der krydser linket, hvordan du kører dit eget relæ, og tasterne.


- [Analysesiderne](advanced/the-analysis-pages/)
- [Detektionslaboratoriet](advanced/the-detection-lab/)
- [Hvad linket sender](advanced/what-the-link-sends/)
- [Kør dit eget relæ](advanced/running-your-own-relay/)
- [Tastaturgenveje](advanced/keyboard-shortcuts/)
