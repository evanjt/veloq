---
title: Connect
description: Un browser o un terminale sul tuo computer che legge e modifica la libreria sul tuo telefono, e il dettaglio sotto.
sidebar:
  order: 6
translatedFrom: 5960fb1c886d1298699b9102b0cdf7eea537ff0f
claims:
  - says: Connect is not behind an experimental switch, and its row in Settings is always shown.
    proof: src/features/settings/screens/SettingsTabScreen.tsx
  - says: There is no account, no cloud copy and no login on the Connect page; the phone answers over one encrypted channel.
    proof: web/connect/index.html
---

Connect lascia che un computer guardi la tua libreria e la modifichi, mentre la libreria resta sul tuo telefono. Non c'è un account e non c'è una copia su un server di Veloq: la pagina, il comando `veloq` e il pacchetto Python interrogano ciascuno il tuo telefono, su un unico canale cifrato tra i due dispositivi.

La pagina è su veloq.fit/connect, e la colleghi inquadrando un codice con il telefono.

## Parti da qui

- [Collegare un computer](linking-a-computer/): inquadra un codice, scegli cosa può fare il computer e togli di nuovo il collegamento.
- [Un giro di Connect](a-tour-of-connect/): le pagine, cosa aggiunge uno schermo largo e cosa resta sul telefono.
- [Importare ed esportare su un computer](import-and-export-on-a-computer/): trascina dentro una cartella di attività, oppure porta fuori la libreria.
- [Quando il collegamento non si forma](when-the-link-does-not-form/): cosa significa ogni messaggio.

## Il dettaglio

Cosa calcolano le pagine di analisi, come il laboratorio di rilevamento prova le impostazioni, cosa attraversa il collegamento, come far girare un tuo relay e le chiavi.


- [Le pagine di analisi](advanced/the-analysis-pages/)
- [Il laboratorio di rilevamento](advanced/the-detection-lab/)
- [Cosa invia il collegamento](advanced/what-the-link-sends/)
- [Far girare il tuo relay](advanced/running-your-own-relay/)
- [Scorciatoie da tastiera](advanced/keyboard-shortcuts/)
