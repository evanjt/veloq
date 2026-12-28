---
title: Leggere i grafici
description: Una corsia per flusso, il marcatore che segue il dito, la tabella degli intervalli e le zone.
sidebar:
  order: 5
translatedFrom: cd8c0008116be974bcce6e2c148d9c68bbe87d90
claims:
  - says: The charts are one lane per stream stacked on one axis, each at its own scale with its own average line.
    proof: src/features/activity/components/ActivityChartsSection.tsx
  - says: A lane appears only when the activity has the stream, and speed or pace shows, never both.
    proof: src/features/activity/lib/chartConfig.ts
  - says: At least one lane stays on, and the choice is kept for every activity.
    proof: src/features/activity/components/ActivityChartsSection.tsx
  - says: Dragging sideways along a chart moves a marker on the map with no hold, and up and down still scrolls.
    proof: src/shared/charts/useChartGestures.ts
  - says: The intervals or laps table is open and tapping a row marks its range on the map.
    proof: src/features/activity/components/IntervalsTable.tsx
  - says: One row previews the time in each zone and opens a full zones page.
    proof: src/features/activity/components/ActivityChartsSection.tsx
  - says: Samples under the sport's auto-pause speed count as stopped and are left out of the pace line and its average.
    proof: src/features/activity/lib/chartConfig.ts
  - says: The weather lanes show the air temperature, feels-like, wind and gust intervals.icu holds for the activity, and Veloq asks no weather service.
    proof: src/features/activity/lib/chartConfig.ts
---

I grafici sono la prima scheda di un'attività. Ogni flusso che l'attività ha riceve una corsia, e le corsie si impilano su un asse condiviso così puoi far scorrere l'occhio lungo la pagina: la salita nella corsia dell'altitudine, la frequenza cardiaca che sale sotto.

## Le corsie

I chip accendono e spengono le corsie:

| Chip | Mostra |
|---|---|
| Power | watt |
| HR | frequenza cardiaca |
| Cad | cadenza, in passi al minuto a piedi |
| Speed | per ogni sport non letto come passo |
| Pace | per corsa e camminata, e per il nuoto ogni 100 m o 100 yd | <!-- figure: the swim pace unit in activity/lib/chartConfig.ts -->
| GAP | passo corretto per la pendenza, da intervals.icu |
| Elev | altitudine |
| Grade | pendenza smussata |
| W'bal | bilancio del W', da intervals.icu |
| Temp | la temperatura del dispositivo |
| {{label chartTypes.airTemp}} | temperatura dell'aria |
| {{label chartTypes.feels}} | temperatura percepita |
| {{label chartTypes.wind}} | velocità del vento, con il punto cardinale del vento nel punto in cui trascini |
| {{label chartTypes.gust}} | velocità delle raffiche di vento |

Le quattro corsie meteo sono il meteo che intervals.icu tiene per l'attività, quindi un'attività senza meteo non ha quel chip. Veloq non interroga alcun servizio meteo. Il titolo di ogni corsia finisce con la sua fonte, così la temperatura del dispositivo e quella del meteo non si confondono.

Un chip c'è solo quando l'attività ha il flusso, quindi una nuotata non ha il chip Power, e non ottieni mai velocità e passo insieme. Il passo corretto per la pendenza e il bilancio del W' vengono da intervals.icu, quindi un'attività da file, da una registrazione o da un'app salute non ha né l'uno né l'altro.

La prima volta vedi la potenza per uno sport che la misura, il passo per una nuotata e la frequenza cardiaca per il resto. Almeno una corsia resta accesa, e ciò che scegli viene ricordato per ogni attività. L'altezza di una corsia si riduce man mano che ne aggiungi, così ci stanno tutte.

Ogni corsia disegna la propria linea della media. Velocità e passo fanno la media di distanza su tempo in movimento, e un tratto più lento della velocità di pausa automatica dello sport conta come fermo: resta fuori dalla linea del passo e dalla media.

L'asse orizzontale può essere distanza o tempo.

## Seguire un punto

Appoggia un dito su un grafico e trascina di lato. Un marcatore ti segue sulla mappa. Non serve tenere premuto prima. Trascinare su o giù continua a scorrere la pagina. Un tocco fissa un punto.

Quando un'attività lunga ha più campioni dei pixel del grafico, ogni pixel tiene il primo, il più basso, il più alto e l'ultimo, così il picco di uno sprint non viene smussato.

Il grafico può andare a schermo intero, e il telefono passa in orizzontale. **Show data** dà lo stesso grafico come tabella, ed è anche ciò che legge un lettore di schermo.

{{walk activity-charts}}

## Intervalli e giri

Sotto le corsie c'è una tabella, intitolata Intervals o Laps a seconda di cosa sono gli elementi, con distanza, tempo, velocità o passo, frequenza cardiaca e potenza per ciascuno. I chip sopra danno il conteggio e il tempo totale per zona. Tocca una riga e il suo tratto viene segnato sulla mappa. Toccala di nuovo per toglierlo. La tabella è aperta, non ripiegata.

## Le zone

Una riga mostra in anteprima il tempo passato in ogni zona. Toccala per la pagina completa.

{{walk activity-zones}} Da dove vengono i limiti, e perché una frequenza cardiaca su un limite conta dove conta, lo trovi in [tempo nelle zone](../../maps-and-charts/advanced/time-in-zones/).
