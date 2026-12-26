---
title: Il feed
description: L'elenco delle attività nella prima scheda, la card in cima e cosa porta ogni card.
sidebar:
  order: 2
translatedFrom: 1cd69f223b018efff1cce8e9621aa9fd0f9151ff
claims:
  - says: The feed lists activities newest first, loads more as you scroll, and syncs when you pull down.
    proof: src/features/home/components/FeedScreen.tsx
  - says: A card shows a map picture, the sport, name and date, then distance, moving time and elevation, a bar of time in zones, then average pace for a run, walk, hike or swim, and load, average heart rate and average power.
    proof: src/features/activity/components/ActivityCard.tsx
  - says: Holding a card opens a menu with details, share, edit card stats, map style, 3D terrain and reset.
    proof: src/features/activity/components/ActivityCardContextMenu.tsx
  - says: The summary card shows one main figure with a sparkline and up to four smaller ones, chosen in Settings.
    proof: src/features/settings/stores/summaryCardPreferences.ts
  - says: A library with no fitness source leads with the week's time, the week's activity count and weight, with no line, and the card is hidden when the library is empty too.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/summary_card_choice.rs
  - says: An activity with no GPS gets a compact card with no map, and a strength session gets a muscle card.
    proof: src/features/activity/components/ActivityCard.tsx
---

La scheda **{{label navigation.feed}}** è dove si apre Veloq. Dalla più recente, fin dove hai sincronizzato.

{{walk tab-feed}}

## L'elenco

Scorri e si caricano le attività più vecchie. Tira giù e Veloq sincronizza. Il pulsante di registrazione si toglie di mezzo mentre scorri verso il basso e torna quando scorri verso l'alto.

## La card di riepilogo

In cima c'è una card con una cifra principale e una linea lungo cui puoi trascinare il dito. Il piccolo pulsante in alto a destra mostra il periodo: 1W, 1M, 3M, 6M o 1Y. Toccalo per passare al successivo, e da 1Y si torna a 1W. Si apre su 1M. Sotto la linea della card ci sono fino a quattro cifre più piccole. Toccane una e si apre il suo grafico. Quali cifre mostrare lo decidi tu in **{{label settings.summaryCard}}**, dentro Settings. <!-- figure: the period list in TIME_RANGES, shared/app/constants.ts -->

{{walk settings-summary-card}}

Se nessuna delle tue fonti porta la variabilità della frequenza cardiaca, la frequenza cardiaca a riposo o il peso, quelle cifre vengono tolte invece di restare vuote.

Una libreria senza una fonte di fitness non ha nulla da tracciare, quindi la card parte dal tempo della settimana, in ore e minuti, con il numero di attività della settimana e il tuo peso accanto, e senza linea. Una settimana senza attività mostra 0 min. Senza fitness e con la libreria vuota, la card sparisce. Scegli una cifra principale tua in **{{label settings.summaryCard}}** e quella scelta resta.

## Una card

Ogni attività è una card:

- l'immagine del tracciato, oppure niente quando manca il GPS, e al suo posto una card più piccola.
- lo sport, il nome e la data, e il nome della fonte quando non arriva da intervals.icu.
- distanza, tempo in movimento e dislivello. Una cifra pari a zero viene omessa.
- una barra del tempo passato in ogni zona, fino a sette, per potenza dove lo sport ce l'ha e per frequenza cardiaca negli altri casi.
- prima il passo medio per corsa, camminata, escursione o nuoto, poi carico, frequenza cardiaca media e potenza media.

Su una card possono comparire due chip. Uno dice che hai fatto un record su un percorso, o di quanto eri indietro rispetto al tuo meglio. L'altro dice che una sezione al suo interno è un record o un miglioramento. Toccane uno per aprire quella parte dell'attività.

Una sessione di forza ha una card dei muscoli lavorati al posto della mappa. Un download fallito lo dice sulla card, con un pulsante per riprovare.

## Tieni premuta una card

Tenendo premuta una card si apre un menu: vedi i dettagli, condividi, modifica le statistiche della card, scegli uno stile di mappa per quella sola attività, attiva il terreno 3D e riporta tutto al predefinito. Condividi c'è solo quando intervals.icu ha dato un nome all'attività, e ciò che condividi è il link a quella pagina.

## Il primo avvio

Con la libreria vuota il feed dice cosa sta aspettando: il primo download, un accesso, una sincronizzazione in pausa, oppure che per ora non c'è niente. Ognuno di questi casi ha un pulsante per il passo successivo.

## Cosa non c'è nel feed

Nel feed non c'è un calendario. L'allenamento previsto per oggi sta nella prima pagina di Insights, e il calendario dell'anno sta in Fitness. Non c'è nemmeno una riga dei totali, solo un conteggio mentre filtri. Vedi [trovare un'attività](../finding-an-activity/).
