---
title: Curve di potenza e di passo
description: Come si calcolano sul telefono la curva di potenza e le curve di passo, e cosa dà solo intervals.icu.
sidebar:
  order: 3
translatedFrom: bf963e7165bb89cd6fe444861945e5130ed1754d
claims:
  - says: Veloq's own curves hold the best power at 61 durations and the best time at 20 distances.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/fitness/curves_local.rs#POWER_DURATIONS
  - says: Only the first stretch of an activity, up to a longest length, is read for the curves, and a missing reading or a gap in the clock reads as nought.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/fitness/curves_local.rs#resample_1hz
  - says: The pace chart shows D' and R² beside the model intervals.icu serves.
    proof: src/features/stats/components/PaceCurveChart.tsx
  - says: The pace curve's distances run from the shortest to the marathon.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/fitness/curves_local.rs#PACE_DISTANCES
  - says: No day's eFTP is fitted on the phone, and one an earlier version fitted is cleared.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/fitness/curves_local/daily.rs#clear_fitted_eftp
  - says: No critical power, critical speed or threshold pace is fitted on the phone, and the ones an earlier version fitted are cleared once.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/fitness/curves_local/daily.rs#clear_fitted_figures
  - says: The curves are kept for windows of seven, thirty, forty-two, ninety, a hundred and eighty and three hundred and sixty-five days, and for all time.
    proof: modules/veloqrs/rust/veloqrs/src/net/offline_prefetch.rs#CURVE_DAYS
  - says: The FTP line on the power curve is the cycling FTP the Thresholds page shows, from intervals.icu's sport settings or a file, never an estimate.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/fitness/sport_settings.rs#cycling_ftp
  - says: The chart tells you when its curve was worked out on the phone from your own activities.
    proof: src/features/stats/components/PowerCurveChart.tsx
---

Una curva di potenza risponde a una domanda: qual è la massima potenza che hai tenuto per ogni durata? Una curva di passo risponde alla stessa domanda per corsa e nuoto: qual è il tempo più rapido con cui hai coperto ogni distanza?

Dove intervals.icu fornisce le curve, Veloq disegna quelle di intervals.icu, con i suoi modelli di potenza. Per le attività che non fornisce, Veloq calcola le curve sul telefono, e lo dice sul grafico.

## Le curve

Per ogni attività Veloq tiene il suo migliore su {{fact curves.durations.length}} durate, dallo scatto più breve fino a due ore, e su {{fact curves.distances.length}} distanze. Una curva della libreria prende il migliore di ogni attività nella finestra. Le finestre sono gli ultimi 7, 30, 42, 90, 180 e 365 giorni, e sempre.

Veloq legge al massimo {{fact curves.maxRideHours}} ore di una singola attività, perché oltre è una registrazione lasciata accesa. Una lettura di potenza mancante conta come zero watt. Una lettura vale per i secondi fino alla successiva, attraverso la pausa che l'orologio dell'attività di solito lascia: il passo di mezzo, o il passo più lungo, fino a dieci secondi, che continua a ripetersi, così un orologio che scrive solo a ogni cambiamento, a distanza di uno-otto secondi, viene letto come continuo. Una pausa più lunga, o un singolo arresto del registratore, è un'interruzione: conta come zero watt per la potenza e chiude la serie per la frequenza cardiaca. Per il passo, un passo più veloce di quanto una persona possa muoversi (12,5 m/s correndo, 8 m/s camminando, 4 m/s nuotando) è un fix GPS sbagliato, e lo sforzo si interrompe lì invece di accreditare il salto. <!-- figure: the gap and speed limits in persistence/fitness/curves_local.rs -->

{{walk fitness-power-curve}}

## Modelli

Veloq non adatta nessun modello suo. Dove intervals.icu fornisce una curva, i suoi modelli (potenza critica, W′ e il resto, e velocità critica e D′ per la corsa) sono mostrati come li ha mandati. Una curva calcolata sul telefono mostra i tuoi migliori e nessun modello, e lo stesso vale per una curva fornita i cui migliori si sono spostati dopo che intervals.icu è stato rimosso, perché il modello non li descrive più.

## FTP stimata

Sul telefono non si calcola nessuna FTP stimata. Un giorno mostra la cifra che intervals.icu ha fornito, o nessuna, e una stima non viene mai presa come la tua FTP. Lo stesso vale per il passo soglia: una lettura è una che intervals.icu ha fornito.

Una versione che adattava da sé queste cifre ne ha lasciate alcune in una libreria. La prossima volta che le cifre della libreria vengono aggiornate, Veloq cancella le velocità critiche che aveva adattato, prendendo le letture del passo soglia nei giorni che contengono una corsa o un nuoto che intervals.icu non fornisce, e lascia ogni altra lettura.

## La linea FTP

La linea FTP tratteggiata sulla curva di potenza ha l'etichetta "FTP setting". Legge l'FTP del ciclismo che {{label thresholds.title}} mostra, dalle tue impostazioni sport di intervals.icu o dal file di un'attività, e mai una stima. Una cifra che digiti sotto {{label thresholds.title}} sposta la linea solo dove Veloq ha valutato quell'attività. Dove intervals.icu fornisce l'FTP, non la sposta.

## Cosa resta a intervals.icu

Alcune curve e cifre sono sempre e solo di intervals.icu: la curva del passo corretto per la pendenza, il bilancio di W′, TRIMP e strain, il recupero della frequenza cardiaca e i modelli di potenza in più. Una libreria senza intervals.icu non li mostra.
